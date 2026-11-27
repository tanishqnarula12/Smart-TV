#!/usr/bin/env python3
"""
TVX server: serves the dashboard files and relays phone-remote commands
over WebSocket, on one port. Standard library only (Python 3.8+), so
there is nothing to install.

    python3 server.py                      # http://0.0.0.0:8000
    python3 server.py --port 8080 --bind 0.0.0.0

Routes
    /            dashboard (index.html)
    /remote      phone remote (remote/index.html)
    /ws?role=tv      WebSocket for the dashboard
    /ws?role=remote  WebSocket for phone remotes
    /healthz         204 if the server is up (used by the extension)
    /api/remote-info    where phones can reach this server (see remote_info)
    /tvx-ca.crt         the TVX certificate to install on a phone once (see HTTPS)
    https://<ip>:8443   the same site over HTTPS, for phones that installed it
    /media/index.json   videos and music found on this device ("On this device" row)
    /media/f/<id>       one of those files, with Range support so the player can seek
    The /media routes only answer the TV itself (localhost), never other
    devices on the Wi-Fi, so nobody else can browse your files.

Relay: every text message from a remote is forwarded unchanged to every TV,
and every message from a TV is forwarded to every remote. The server also
tells each side how many of the other side are connected:
    to remotes: {"t":"tvs","n":1}      to TVs: {"t":"remotes","n":2}
"""
import argparse
import asyncio
import base64
import hashlib
import ipaddress
import json
import os
import re
import shutil
import signal
import socket
import ssl
import struct
import subprocess
import sys
import time
from email.utils import formatdate
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

ROOT = Path(__file__).resolve().parent
WS_GUID = b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
MAX_MESSAGE = 4096          # remote messages are tiny; anything bigger is dropped
PING_EVERY = 20             # seconds; lets dead phone connections time out

ROUTES = {"/": "index.html", "/remote": "remote/index.html", "/remote/": "remote/index.html"}
HIDDEN = {"server.py", "deploy.sh"}
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".webmanifest": "application/manifest+json",
    ".md": "text/plain; charset=utf-8",
}

# ---- "On this device": folders searched for videos and music ----
# ChromeOS folders appear here once shared with Linux (Files app → right-click
# → Share with Linux): Downloads at /mnt/chromeos/MyFiles/Downloads, USB
# drives under /mnt/chromeos/removable/<name>. "Linux files" is the home folder.
MEDIA_DIRS = ["~/Videos", "~/Movies", "~/Music", "~/Downloads", "~",
              "/mnt/chromeos/MyFiles", "/mnt/chromeos/removable"]
MEDIA_KINDS = {
    ".mp4": ("video", "video/mp4"), ".m4v": ("video", "video/mp4"), ".webm": ("video", "video/webm"),
    ".mkv": ("video", "video/x-matroska"), ".mov": ("video", "video/quicktime"),
    ".mp3": ("audio", "audio/mpeg"), ".m4a": ("audio", "audio/mp4"), ".aac": ("audio", "audio/aac"),
    ".ogg": ("audio", "audio/ogg"), ".oga": ("audio", "audio/ogg"), ".opus": ("audio", "audio/ogg"),
    ".flac": ("audio", "audio/flac"), ".wav": ("audio", "audio/wav"),
}
MEDIA_MAX_FILES = 400       # newest first
MEDIA_MAX_DEPTH = 4         # folders deep, below each starting folder
MEDIA_SKIP = {"node_modules", "__pycache__", "venv", "site-packages", "Trash"}
CHUNK = 256 * 1024
media_cache = {"at": 0.0, "items": [], "paths": {}, "roots": []}

PORT = 8000
PUBLIC_HOST = ""  # optional --public-host: the address phones should use, if you want to fix it
last_seen = {"host": "", "at": 0.0}   # the address the last phone on the Wi-Fi used to reach us
closing = set()   # connections we've already said goodbye to (never send them anything else)
tvs = set()       # StreamWriters of connected dashboards
remotes = set()   # StreamWriters of connected phone remotes


# ---------------------------------------------------------------- HTTP ----

def respond(writer, status, headers=None, body=b"", head_only=False, length=None):
    lines = [f"HTTP/1.1 {status}", f"Date: {formatdate(usegmt=True)}", "Server: TVX"]
    for k, v in (headers or {}).items():
        lines.append(f"{k}: {v}")
    lines.append(f"Content-Length: {len(body) if length is None else length}")
    writer.write(("\r\n".join(lines) + "\r\n\r\n").encode("latin-1"))
    if body and not head_only:
        writer.write(body)


def resolve(path):
    """Map a URL path to a file inside ROOT, or None."""
    rel = ROUTES.get(path, path.lstrip("/"))
    if rel == "" or rel.endswith("/"):
        rel += "index.html"
    target = (ROOT / rel).resolve()
    try:
        parts = target.relative_to(ROOT).parts
    except ValueError:
        return None                                   # outside the project
    if any(p.startswith(".") for p in parts) or target.name in HIDDEN:
        return None
    return target


async def serve_file(writer, method, path, headers, local=False):
    """Answer one static-file request. Returns True to keep the connection open.
    `local` is True when the request comes from this machine (the TV)."""
    keep_alive = headers.get("connection", "").lower() != "close"
    conn = {"Connection": "keep-alive" if keep_alive else "close"}

    if method not in ("GET", "HEAD"):
        respond(writer, "405 Method Not Allowed", {**conn, "Connection": "close"})
        return False

    # Cheap "are you there?" check. The extension calls this before opening its
    # WebSocket, because a failed fetch is silent but a failed WebSocket is
    # logged as an error on chrome://extensions.
    if path == "/healthz":
        respond(writer, "204 No Content", {**conn, "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*"})
        return keep_alive

    if path == "/tvx-ca.crt" and tls["ctx"]:
        body = (TLS_DIR / "ca.crt").read_bytes()
        respond(writer, "200 OK", {**conn, "Content-Type": "application/x-x509-ca-cert", "Cache-Control": "no-store",
                                   "Content-Disposition": 'attachment; filename="TVX-remote.crt"'}, body,
                head_only=(method == "HEAD"))
        return keep_alive

    if path == "/api/remote-info":
        info = remote_info()
        # For a phone: can it switch to HTTPS at the address it used? (One-tap voice, see HTTPS.)
        host = headers.get("host", "").rsplit(":", 1)[0].strip("[]")
        info["https"] = bool(tls["ctx"]) and host in tls["ips"]
        info["httpsPort"] = HTTPS_PORT if tls["ctx"] else None
        body = json.dumps(info, separators=(",", ":")).encode()
        respond(writer, "200 OK", {**conn, "Content-Type": "application/json", "Cache-Control": "no-store"}, body,
                head_only=(method == "HEAD"))
        return keep_alive

    if path.startswith("/media/"):
        if not local:
            respond(writer, "403 Forbidden", {**conn, "Content-Type": "text/plain"}, b"Only the TV can see its media")
            return keep_alive
        if path == "/media/index.json":
            body = json.dumps(media_index(), separators=(",", ":")).encode()
            respond(writer, "200 OK", {**conn, "Content-Type": "application/json", "Cache-Control": "no-store"}, body,
                    head_only=(method == "HEAD"))
            return keep_alive
        if path.startswith("/media/f/"):
            return await serve_media(writer, method, path[9:], headers, conn, keep_alive)
        respond(writer, "404 Not Found", {**conn, "Content-Type": "text/plain"}, b"Not found")
        return keep_alive

    target = resolve(unquote(path))
    if target and target.is_dir():
        respond(writer, "301 Moved Permanently", {**conn, "Location": path.rstrip("/") + "/"})
        return keep_alive
    if not target or not target.is_file():
        respond(writer, "404 Not Found", {**conn, "Content-Type": "text/plain"}, b"Not found")
        return keep_alive

    stat = target.stat()
    etag = f'"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
    # no-cache = always revalidate, so a fresh deploy shows up on a normal reload.
    base = {**conn, "Cache-Control": "no-cache", "ETag": etag}
    if headers.get("if-none-match") == etag:
        respond(writer, "304 Not Modified", base)
        return keep_alive

    body = target.read_bytes()
    ctype = TYPES.get(target.suffix.lower(), "application/octet-stream")
    respond(writer, "200 OK", {**base, "Content-Type": ctype}, body, head_only=(method == "HEAD"))
    return keep_alive


# --------------------------------------------------------------- media ----

def root_label(root):
    """A friendly name for a starting folder, shown on the TV."""
    if root.parent == Path("/mnt/chromeos/removable"):
        return f"USB · {root.name}"
    if root == Path("/mnt/chromeos/MyFiles"):
        return "My files"
    if root == Path.home():
        return "Linux files"
    return root.name


def scan_media():
    """Find video and music files in MEDIA_DIRS (newest first). Hidden folders,
    TVX itself and heavy developer folders are skipped, and the walk is
    limited in depth and size so a huge drive can't stall the server."""
    roots, seen, found = [], set(), []
    for raw in MEDIA_DIRS:
        base = Path(os.path.expanduser(raw))
        starts = [base]
        if base == Path("/mnt/chromeos/removable"):         # each USB drive is its own starting folder
            try:
                starts = sorted(base.iterdir())
            except OSError:
                starts = []
        for start in starts:
            try:
                start = start.resolve()
            except OSError:
                continue
            if not start.is_dir() or start in seen:
                continue
            seen.add(start)
            roots.append(root_label(start))
            depth0 = len(start.parts)
            # "~" itself: only files directly in it (its subfolders are listed separately).
            max_depth = 0 if start == Path.home() else MEDIA_MAX_DEPTH
            walked = 0
            for folder, dirs, files in os.walk(start, onerror=lambda e: None):
                walked += 1
                if walked > 3000:                           # a huge drive: stop here, the newest files are enough
                    break
                here = Path(folder)
                level = len(here.parts) - depth0
                dirs[:] = [] if level >= max_depth else [
                    d for d in dirs
                    if not d.startswith(".") and d not in MEDIA_SKIP and (here / d) != ROOT and (here / d) not in seen
                ]
                for name in files:
                    kind = MEDIA_KINDS.get(os.path.splitext(name)[1].lower())
                    if not kind or name.startswith("."):
                        continue
                    p = here / name
                    try:
                        st = p.stat()
                    except OSError:
                        continue
                    found.append((st.st_mtime, p, kind[0], st.st_size, here.name if here != start else root_label(start)))
                if len(found) > MEDIA_MAX_FILES * 4:
                    break
    found.sort(key=lambda f: f[0], reverse=True)
    items, paths = [], {}
    for mtime, p, kind, size, folder in found[:MEDIA_MAX_FILES]:
        mid = hashlib.sha1(os.fsencode(p)).hexdigest()[:16]
        if mid in paths:
            continue
        paths[mid] = p
        items.append({"id": mid, "name": p.stem, "ext": p.suffix.lower()[1:], "kind": kind,
                      "size": size, "mtime": int(mtime), "folder": folder})
    return roots, items, paths


def media_index():
    if time.monotonic() - media_cache["at"] > 10:          # rescan at most every 10 seconds
        roots, items, paths = scan_media()
        media_cache.update(at=time.monotonic(), roots=roots, items=items, paths=paths)
    shared = Path("/mnt/chromeos/MyFiles").is_dir() or Path("/mnt/chromeos/removable").is_dir()
    return {"roots": media_cache["roots"], "shared": shared, "items": media_cache["items"]}


async def serve_media(writer, method, mid, headers, conn, keep_alive):
    """Stream one media file in chunks (never the whole file in memory), with
    Range support so the player can seek and Chrome can read the end of MP4s."""
    path = media_cache["paths"].get(mid)
    if path is None:
        media_cache["at"] = 0                               # maybe it's new: rescan once
        media_index()
        path = media_cache["paths"].get(mid)
    try:
        size = path.stat().st_size if path else -1
    except OSError:
        size = -1
    if size < 0:
        respond(writer, "404 Not Found", {**conn, "Content-Type": "text/plain"}, b"Not found")
        return keep_alive

    start, end, status = 0, size - 1, "200 OK"
    m = re.fullmatch(r"\s*bytes=(\d*)-(\d*)\s*", headers.get("range", ""))
    if m and (m.group(1) or m.group(2)):
        if m.group(1):
            start = int(m.group(1))
            end = min(int(m.group(2)), size - 1) if m.group(2) else size - 1
        else:                                               # "bytes=-500": the last 500 bytes
            start = max(0, size - int(m.group(2)))
        if start > end:
            respond(writer, "416 Range Not Satisfiable", {**conn, "Content-Range": f"bytes */{size}"})
            return keep_alive
        status = "206 Partial Content"

    ctype = MEDIA_KINDS.get(path.suffix.lower(), ("", "application/octet-stream"))[1]
    hdrs = {**conn, "Content-Type": ctype, "Accept-Ranges": "bytes", "Cache-Control": "no-store"}
    if status.startswith("206"):
        hdrs["Content-Range"] = f"bytes {start}-{end}/{size}"
    length = end - start + 1
    respond(writer, status, hdrs, length=length)
    if method == "HEAD":
        return keep_alive
    with open(path, "rb") as f:
        f.seek(start)
        left = length
        while left > 0:
            chunk = f.read(min(CHUNK, left))
            if not chunk:
                break
            writer.write(chunk)
            left -= len(chunk)
            await writer.drain()                            # wait for the TV to take it (it may stop and seek)
    return keep_alive if left == 0 else False


def is_local(writer):
    peer = writer.get_extra_info("peername")
    try:
        return ipaddress.ip_address(peer[0].split("%")[0]).is_loopback
    except (TypeError, ValueError, IndexError):
        return False


# ----------------------------------------------------------- WebSocket ----

def frame(opcode, payload=b""):
    """Build one unmasked server-to-client frame."""
    n = len(payload)
    if n < 126:
        header = struct.pack("!BB", 0x80 | opcode, n)
    elif n < 65536:
        header = struct.pack("!BBH", 0x80 | opcode, 126, n)
    else:
        header = struct.pack("!BBQ", 0x80 | opcode, 127, n)
    return header + payload


async def read_message(reader):
    """Read one complete message (joining fragments). Returns (opcode, payload)."""
    opcode, chunks, size = None, [], 0
    while True:
        b1, b2 = await reader.readexactly(2)
        fin, op, masked, n = b1 & 0x80, b1 & 0x0F, b2 & 0x80, b2 & 0x7F
        if n == 126:
            n = struct.unpack("!H", await reader.readexactly(2))[0]
        elif n == 127:
            n = struct.unpack("!Q", await reader.readexactly(8))[0]
        if n > MAX_MESSAGE:
            raise ValueError("message too large")
        mask = await reader.readexactly(4) if masked else None
        data = await reader.readexactly(n)
        if mask:
            data = bytes(b ^ mask[i & 3] for i, b in enumerate(data))
        if op >= 0x8:                       # control frames are never fragmented
            return op, data
        if op:
            opcode = op
        chunks.append(data)
        size += n
        if size > MAX_MESSAGE:
            raise ValueError("message too large")
        if fin:
            return opcode, b"".join(chunks)


def send_all(peers, text):
    data = frame(0x1, text.encode("utf-8"))
    for w in list(peers):
        if w.is_closing():
            peers.discard(w)
            continue
        if w in closing:
            continue
        w.write(data)                       # non-blocking; the transport sends immediately


def announce():
    send_all(remotes, json.dumps({"t": "tvs", "n": len(tvs)}, separators=(",", ":")))
    send_all(tvs, json.dumps({"t": "remotes", "n": len(remotes)}, separators=(",", ":")))


async def websocket(reader, writer, headers, role):
    key = headers.get("sec-websocket-key")
    if not key or headers.get("sec-websocket-version") != "13":
        respond(writer, "400 Bad Request", {"Connection": "close"})
        return
    accept = base64.b64encode(hashlib.sha1(key.encode() + WS_GUID).digest()).decode()
    writer.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
        f"Sec-WebSocket-Accept: {accept}\r\n\r\n".encode()
    )

    mine, others = (tvs, remotes) if role == "tv" else (remotes, tvs)
    mine.add(writer)
    announce()
    log(f"{role} connected    ({len(tvs)} tv, {len(remotes)} remote)")
    try:
        while True:
            opcode, payload = await read_message(reader)
            if opcode == 0x8:                               # close
                # Answer a goodbye only if we haven't sent ours already: a second
                # close frame makes browsers log "Close received after close".
                if writer not in closing:
                    closing.add(writer)
                    writer.write(frame(0x8, payload[:2]))
                break
            if opcode == 0x9:                               # ping -> pong
                writer.write(frame(0xA, payload))
            elif opcode == 0x1 and payload != b'{"t":"hb"}':   # text: relay as-is (heartbeats stop here)
                send_all(others, payload.decode("utf-8", "replace"))
    finally:
        mine.discard(writer)
        closing.discard(writer)
        announce()
        log(f"{role} disconnected ({len(tvs)} tv, {len(remotes)} remote)")


async def keepalive():
    ping = frame(0x9)
    while True:
        await asyncio.sleep(PING_EVERY)
        for w in list(tvs | remotes):
            if not w.is_closing() and w not in closing:
                w.write(ping)


# -------------------------------------------------------------- server ----

async def handle(reader, writer):
    sock = writer.get_extra_info("socket")
    if sock is not None:
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)   # no Nagle delay
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
    try:
        while True:
            head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=60)
            request_line, *lines = head.decode("latin-1").split("\r\n")
            method, target, _ = request_line.split(" ", 2)
            headers = {}
            for line in lines:
                if ":" in line:
                    k, v = line.split(":", 1)
                    headers[k.strip().lower()] = v.strip()
            url = urlsplit(target)
            if url.path == "/ws" and "websocket" in headers.get("upgrade", "").lower():
                role = parse_qs(url.query).get("role", ["remote"])[0]
                await websocket(reader, writer, headers, "tv" if role == "tv" else "remote")
                return
            local = is_local(writer)
            if not local:
                note_phone_address(headers.get("host", ""))
            if not await serve_file(writer, method, url.path, headers, local):
                await writer.drain()
                return
            await writer.drain()
    except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError,
            ConnectionError, ValueError):
        pass
    finally:
        writer.close()


def log(msg):
    print(msg, flush=True)


# ----------------------------------------------------- phone address ----
# Where can a phone reach this server? Nothing is fixed in the code: TVX asks
# /api/remote-info whenever it loads (and when the network comes back), and
# draws the QR code from the answer. In order:
#   explicit  --public-host / TVX_PUBLIC_HOST, if you set one
#   detected  this machine's own address on the network (the route it would
#             use), when that's an address phones can reach
#   seen      the address phones on the Wi-Fi used in the last 10 minutes
# On a Chromebook the server runs in the Linux container, whose only address
# is ChromeOS's internal 100.115.92.x network: phones can't reach that, so
# it's never offered. There the TVX Companion extension, which runs on the
# ChromeOS side, tells TVX the Chromebook's Wi-Fi address instead.

def reachable(ip):
    try:
        a = ipaddress.IPv4Address(ip)
    except ValueError:
        return False
    return not (a.is_loopback or a.is_link_local or a.is_unspecified or a.is_multicast
                or a in ipaddress.IPv4Network("100.115.92.0/23"))   # ChromeOS-internal (Linux, Android)


def detect_ip():
    """This machine's address on the network: the one its default route uses."""
    found = []
    for probe in ("10.255.255.255", "192.168.255.255", "172.31.255.255", "8.8.8.8"):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                s.connect((probe, 1))                   # UDP: nothing is sent, it only picks a route
                found.append(s.getsockname()[0])
        except OSError:
            pass
    try:
        found += [ai[4][0] for ai in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)]
    except OSError:
        pass
    return next((ip for ip in found if reachable(ip)), "")


def note_phone_address(host_header):
    host = host_header.rsplit(":", 1)[0].strip("[]") if host_header else ""
    if reachable(host):
        last_seen.update(host=host, at=time.monotonic())
        tls_cover(host)


# --------------------------------------------------------------- HTTPS ----
# Android Chrome only gives a page the microphone (one-tap voice), and only
# installs it as an app (Share menu), on HTTPS. A certificate from a public
# authority needs a domain name; TVX only has a changing IP. So TVX is its
# own small certificate authority:
#   - made once, kept in ~/.config/tvx/tls (outside ~/tvx: deploys never touch it);
#   - limited by "name constraints" to home-network addresses (10.x, 172.16-31.x,
#     192.168.x), so even installed on a phone it can't vouch for any website;
#   - installed on the phone once (/tvx-ca.crt);
#   - whenever a phone reaches TVX at an address it hasn't signed for yet (a
#     new Wi-Fi, a hotspot), TVX signs a new certificate that covers it, so
#     https://<current ip>:8443 is trusted on every network.
# Needs the `openssl` command (Debian has it; otherwise HTTPS is just off).
HTTPS_PORT = 8443
TLS_DIR = Path(os.environ.get("TVX_TLS_DIR", "~/.config/tvx/tls")).expanduser()
PERMITTED = [ipaddress.IPv4Network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")]
tls = {"ctx": None, "ips": []}          # ips: addresses the current certificate covers, newest first


def openssl(*args):
    subprocess.run(["openssl", *args], check=True, capture_output=True, timeout=60)


def tls_setup():
    """Make the certificate authority (first run only) and a certificate; return an SSL context or None."""
    if not shutil.which("openssl"):
        log("  HTTPS off: install openssl (sudo apt install openssl) for one-tap voice on phones")
        return None
    TLS_DIR.mkdir(parents=True, exist_ok=True)
    os.chmod(TLS_DIR, 0o700)
    ca_key, ca_crt, key = TLS_DIR / "ca.key", TLS_DIR / "ca.crt", TLS_DIR / "tvx.key"
    if not (ca_key.exists() and ca_crt.exists()):
        constraints = ",".join(f"permitted;IP:{n.network_address}/{n.netmask}" for n in PERMITTED)
        openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "3650",
                "-keyout", str(ca_key), "-out", str(ca_crt), "-subj", "/CN=TVX Remote (this TV only)",
                "-addext", "basicConstraints=critical,CA:TRUE,pathlen:0",
                "-addext", "keyUsage=critical,keyCertSign,cRLSign",
                # IP: home networks only. DNS: one name that can't exist, so no website either.
                "-addext", f"nameConstraints=critical,{constraints},permitted;DNS:tvx.invalid")
        log("  HTTPS: made the TVX certificate authority (install /tvx-ca.crt on the phone once)")
    if not key.exists():
        openssl("genrsa", "-out", str(key), "2048")
    for f in (ca_key, key):
        os.chmod(f, 0o600)
    try:
        tls["ips"] = [ip for ip in json.loads((TLS_DIR / "ips.json").read_text()) if covered(ip)][:12]
    except (OSError, ValueError):
        tls["ips"] = []
    tls_issue()
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(TLS_DIR / "tvx.crt", key)
    return ctx


def covered(ip):
    try:
        a = ipaddress.IPv4Address(ip)
    except ValueError:
        return False
    return any(a in n for n in PERMITTED)


def tls_issue():
    """Sign a certificate (397 days) for every address phones have used lately."""
    ips = tls["ips"] or ["10.0.0.1"]                      # a placeholder until the first phone connects
    san = ",".join(f"IP:{ip}" for ip in ips)
    ext = TLS_DIR / "tvx.ext"
    ext.write_text("basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\n"
                   "extendedKeyUsage=serverAuth\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid,issuer\n"
                   f"subjectAltName={san}\n")
    csr, tmp = TLS_DIR / "tvx.csr", TLS_DIR / "tvx.crt.new"
    openssl("req", "-new", "-key", str(TLS_DIR / "tvx.key"), "-subj", "/CN=TVX", "-out", str(csr))
    openssl("x509", "-req", "-in", str(csr), "-CA", str(TLS_DIR / "ca.crt"), "-CAkey", str(TLS_DIR / "ca.key"),
            "-set_serial", str(int(time.time() * 1000)), "-days", "397", "-sha256", "-extfile", str(ext), "-out", str(tmp))
    # The certificate followed by the authority's, so phones get the whole chain.
    (TLS_DIR / "tvx.crt").write_bytes(tmp.read_bytes() + (TLS_DIR / "ca.crt").read_bytes())
    tmp.unlink()
    (TLS_DIR / "ips.json").write_text(json.dumps(tls["ips"]))


def tls_cover(ip):
    """A phone used `ip`: make sure the certificate covers it (new network = new certificate)."""
    if not tls["ctx"] or ip in tls["ips"] or not covered(ip):
        return
    tls["ips"] = [ip] + tls["ips"][:11]
    try:
        tls_issue()
        tls["ctx"].load_cert_chain(TLS_DIR / "tvx.crt", TLS_DIR / "tvx.key")   # new connections get it
        log(f"  HTTPS: certificate now covers {ip}")
    except (OSError, subprocess.SubprocessError, ssl.SSLError) as err:
        log(f"  HTTPS: couldn't sign for {ip}: {err}")


def remote_info():
    if PUBLIC_HOST:
        ip, source = PUBLIC_HOST, "explicit"
    elif detect_ip():
        ip, source = detect_ip(), "detected"
    elif last_seen["host"] and time.monotonic() - last_seen["at"] < 600:
        ip, source = last_seen["host"], "seen"
    else:
        return {"url": None, "ip": None, "port": PORT, "source": None}
    return {"url": f"http://{ip}:{PORT}/remote", "ip": ip, "port": PORT, "source": source}


async def main():
    ap = argparse.ArgumentParser(description="TVX dashboard + phone remote server")
    ap.add_argument("--port", type=int, default=int(os.environ.get("TVX_PORT", 8000)))
    ap.add_argument("--bind", default="0.0.0.0")
    ap.add_argument("--public-host", default=os.environ.get("TVX_PUBLIC_HOST", ""),
                    help="optional: always show this address for the phone remote (normally it's found automatically)")
    ap.add_argument("--media", action="append", default=[], metavar="DIR",
                    help="another folder to look for videos and music in (can be repeated)")
    ap.add_argument("--https-port", type=int, default=int(os.environ.get("TVX_HTTPS_PORT", 8443)),
                    help="HTTPS port for phones (one-tap voice); 0 turns HTTPS off")
    args = ap.parse_args()
    MEDIA_DIRS.extend(args.media)

    global PORT, PUBLIC_HOST, HTTPS_PORT
    PORT, PUBLIC_HOST, HTTPS_PORT = args.port, args.public_host.strip(), args.https_port

    loop = asyncio.get_running_loop()
    # A phone that hasn't installed the TVX certificate yet fails the HTTPS
    # handshake when the remote checks for it: expected, not worth a log line.
    # One short line (at most every 30 s) says why, which helps when a phone won't switch.
    said = {"at": 0.0}
    def quiet_tls(loop_, context):
        err = context.get("exception")
        if isinstance(err, (ssl.SSLError, ConnectionError)) or "SSL" in context.get("message", ""):
            if time.monotonic() - said["at"] > 30:
                said["at"] = time.monotonic()
                reason = getattr(err, "reason", None) or type(err).__name__
                hint = " (the phone doesn't trust the TVX certificate yet)" if "UNKNOWN_CA" in str(reason) else ""
                log(f"  HTTPS: a phone refused the connection: {reason}{hint}")
            return
        loop_.default_exception_handler(context)
    loop.set_exception_handler(quiet_tls)

    server = await asyncio.start_server(handle, args.bind, args.port, reuse_address=True, limit=16384)
    log(f"TVX serving {ROOT} on http://{args.bind}:{args.port}")
    secure = None
    if HTTPS_PORT:
        try:
            tls["ctx"] = tls_setup()
        except (OSError, subprocess.SubprocessError, ssl.SSLError) as err:
            log(f"  HTTPS off: {err}")
            tls["ctx"] = None
        if tls["ctx"]:
            secure = await asyncio.start_server(handle, args.bind, HTTPS_PORT, ssl=tls["ctx"], reuse_address=True,
                                                limit=16384, ssl_handshake_timeout=10)
            log(f"  HTTPS for phones on port {HTTPS_PORT} (certificate covers: {', '.join(tls['ips']) or 'nothing yet'})")
    info = remote_info()
    log(f"  phone remote: {info['url']} ({info['source']})" if info["url"]
        else "  phone remote: address shown on the TV (found by TVX Companion on a Chromebook)")
    loop.create_task(keepalive())

    # On stop/restart (deploy.sh, systemd, Ctrl+C) say goodbye to every
    # client with a WebSocket close frame (1001 "going away"), so they see a
    # clean disconnect and simply reconnect, instead of a reset connection.
    stopping = asyncio.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        try:
            loop.add_signal_handler(sig, stopping.set)
        except (NotImplementedError, RuntimeError):
            pass
    if secure:
        loop.create_task(secure.serve_forever())
    async with server:
        serve = loop.create_task(server.serve_forever())
        await stopping.wait()
        bye = frame(0x8, struct.pack("!H", 1001) + b"server restarting")
        for w in list(tvs | remotes):
            if not w.is_closing() and w not in closing:
                closing.add(w)
                w.write(bye)
        await asyncio.sleep(0.15)          # let the close frames go out
        for w in list(tvs | remotes):
            w.close()
        serve.cancel()
        if secure:
            secure.close()
        log("TVX server stopped")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        sys.exit(0)
