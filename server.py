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
import signal
import socket
import struct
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

REMOTE_URL = ""   # set from --public-host; shown on the TV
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
    if role == "tv" and REMOTE_URL:
        # Tell the dashboard where phones should go, so it can show the address on screen.
        send_all({writer}, json.dumps({"t": "hello", "remote": REMOTE_URL}, separators=(",", ":")))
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
            if not await serve_file(writer, method, url.path, headers, is_local(writer)):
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


def lan_ips():
    ips = set()
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            ips.add(s.getsockname()[0])
    except OSError:
        pass
    return sorted(ips)


async def main():
    ap = argparse.ArgumentParser(description="TVX dashboard + phone remote server")
    ap.add_argument("--port", type=int, default=int(os.environ.get("TVX_PORT", 8000)))
    ap.add_argument("--bind", default="0.0.0.0")
    ap.add_argument("--public-host", default=os.environ.get("TVX_PUBLIC_HOST", ""),
                    help="the Chromebook's Wi-Fi IP, shown on the TV as the phone-remote address")
    ap.add_argument("--media", action="append", default=[], metavar="DIR",
                    help="another folder to look for videos and music in (can be repeated)")
    args = ap.parse_args()
    MEDIA_DIRS.extend(args.media)

    global REMOTE_URL
    if args.public_host:
        REMOTE_URL = f"http://{args.public_host}:{args.port}/remote"

    server = await asyncio.start_server(handle, args.bind, args.port, reuse_address=True, limit=16384)
    log(f"TVX serving {ROOT} on http://{args.bind}:{args.port}")
    for ip in lan_ips():
        log(f"  container address: http://{ip}:{args.port}  (remote: /remote)")
    loop = asyncio.get_running_loop()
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
        log("TVX server stopped")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        sys.exit(0)
