"""Tiny stdlib-only Chrome DevTools Protocol client (WebSocket over raw sockets).
No third-party packages needed. Single-threaded: events are collected while we wait for replies."""
import base64, json, os, socket, struct, time
from urllib.parse import urlparse


class CDPError(Exception):
    pass


class WS:
    def __init__(self, url):
        u = urlparse(url)
        self.sock = socket.create_connection((u.hostname, u.port), timeout=10)
        key = base64.b64encode(os.urandom(16)).decode()
        req = (f"GET {u.path} HTTP/1.1\r\nHost: {u.hostname}:{u.port}\r\nUpgrade: websocket\r\n"
               f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n")
        self.sock.sendall(req.encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise CDPError("websocket handshake failed")
            buf += chunk
        head, self.buf = buf.split(b"\r\n\r\n", 1)
        if b" 101 " not in head.split(b"\r\n")[0]:
            raise CDPError("websocket upgrade refused: " + head.decode(errors="replace")[:200])

    def send(self, text):
        data = text.encode()
        n = len(data)
        hdr = bytearray([0x81])
        if n < 126:
            hdr.append(0x80 | n)
        elif n < 65536:
            hdr.append(0x80 | 126); hdr += struct.pack(">H", n)
        else:
            hdr.append(0x80 | 127); hdr += struct.pack(">Q", n)
        mask = os.urandom(4)
        hdr += mask
        self.sock.sendall(bytes(hdr) + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def _need(self, n):
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise CDPError("websocket closed")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def recv(self, timeout):
        """Return next text message, or None on timeout."""
        self.sock.settimeout(timeout)
        try:
            msg = b""
            while True:
                b0, b1 = self._need(2)
                op, ln = b0 & 0x0F, b1 & 0x7F
                if ln == 126:
                    ln = struct.unpack(">H", self._need(2))[0]
                elif ln == 127:
                    ln = struct.unpack(">Q", self._need(8))[0]
                payload = self._need(ln)
                if op == 0x8:
                    raise CDPError("websocket closed by browser")
                if op in (0x9, 0xA):
                    continue
                msg += payload
                if b0 & 0x80:
                    return msg.decode("utf-8", "replace")
        except socket.timeout:
            return None
        finally:
            self.sock.settimeout(None)

    def close(self):
        try:
            self.sock.close()
        except Exception:
            pass


class Page:
    """One CDP page session. `events` handlers get every event dict."""

    def __init__(self, ws_url, on_event=None):
        self.ws = WS(ws_url)
        self.n = 0
        self.on_event = on_event
        self.loaded = 0

    def _handle(self, m):
        if "method" in m:
            if m["method"] == "Page.loadEventFired":
                self.loaded += 1
            if self.on_event:
                self.on_event(m)

    def call(self, method, timeout=30, **params):
        self.n += 1
        mid = self.n
        self.ws.send(json.dumps({"id": mid, "method": method, "params": params}))
        end = time.time() + timeout
        while time.time() < end:
            raw = self.ws.recv(max(0.05, end - time.time()))
            if raw is None:
                continue
            m = json.loads(raw)
            if m.get("id") == mid:
                if "error" in m:
                    raise CDPError(f"{method}: {m['error']}")
                return m.get("result", {})
            self._handle(m)
        raise CDPError(f"timeout waiting for {method}")

    def pump(self, secs):
        end = time.time() + secs
        while time.time() < end:
            raw = self.ws.recv(max(0.01, end - time.time()))
            if raw is not None:
                self._handle(json.loads(raw))

    def wait_load(self, before, timeout=20):
        end = time.time() + timeout
        while self.loaded <= before and time.time() < end:
            self.pump(0.05)
        if self.loaded <= before:
            raise CDPError("page load timeout")

    def goto(self, url):
        before = self.loaded
        self.call("Page.navigate", url=url)
        self.wait_load(before)

    def reload(self):
        before = self.loaded
        self.call("Page.reload", ignoreCache=True)
        self.wait_load(before)

    def eval(self, expr):
        r = self.call("Runtime.evaluate", expression=expr, returnByValue=True, awaitPromise=True)
        if "exceptionDetails" in r:
            d = r["exceptionDetails"]
            raise CDPError("JS eval error: " + (d.get("exception", {}).get("description") or d.get("text", "")))
        return r["result"].get("value")

    def mouse_click(self, x, y):
        for t in ("mousePressed", "mouseReleased"):
            self.call("Input.dispatchMouseEvent", type=t, x=x, y=y, button="left", clickCount=1)

    def close(self):
        self.ws.close()
