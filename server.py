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

Relay: every text message from a remote is forwarded unchanged to every TV,
and every message from a TV is forwarded to every remote. The server also
tells each side how many of the other side are connected:
    to remotes: {"t":"tvs","n":1}      to TVs: {"t":"remotes","n":2}
"""
import argparse
import asyncio
import base64
import hashlib
import json
import os
import signal
import socket
import struct
import sys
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

REMOTE_URL = ""   # set from --public-host; shown on the TV
closing = set()   # connections we've already said goodbye to (never send them anything else)
tvs = set()       # StreamWriters of connected dashboards
remotes = set()   # StreamWriters of connected phone remotes


# ---------------------------------------------------------------- HTTP ----

def respond(writer, status, headers=None, body=b"", head_only=False):
    lines = [f"HTTP/1.1 {status}", f"Date: {formatdate(usegmt=True)}", "Server: TVX"]
    for k, v in (headers or {}).items():
        lines.append(f"{k}: {v}")
    lines.append(f"Content-Length: {len(body)}")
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


async def serve_file(writer, method, path, headers):
    """Answer one static-file request. Returns True to keep the connection open."""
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
            if not await serve_file(writer, method, url.path, headers):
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
    args = ap.parse_args()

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
