"""Hugging Face over real HTTPS on 127.0.0.1, for the tests of the model download's real opener (Python's own urllib,
TLS and redirect handling, with nothing replaced inside generation/model_fetch.py).

A certificate authority of the test's own, trusted through ``SSL_CERT_FILE``, signs a server certificate for
huggingface.co, *.hf.co, *.huggingface.co, evilhf.co and 127.0.0.1; a second server shows a certificate no one signed;
a third takes connections and says nothing (a TLS handshake that never ends).
``socket.getaddrinfo`` is replaced while a test runs: those names lead to the servers on 127.0.0.1 and every other name
fails, so no request leaves this computer. Every request a server receives is recorded with its headers.

The certificates are made here from the standard library only (RSA 2048, SHA-256, X.509 v3 with the extensions a
strict verifier asks for): the CI machines have no package that makes certificates.
"""
from __future__ import annotations

import base64
import contextlib
import datetime
import hashlib
import http.server
import ipaddress
import math
import os
import random
import socket
import ssl
import threading
from pathlib import Path
from unittest import mock

NAMES = ("huggingface.co", "*.hf.co", "*.xethub.hf.co", "*.huggingface.co", "evilhf.co")


# --- DER and X.509 ------------------------------------------------------------------------------------------------
def _tlv(tag: int, body: bytes) -> bytes:
    if len(body) < 0x80:
        return bytes([tag, len(body)]) + body
    size = len(body).to_bytes((len(body).bit_length() + 7) // 8, "big")
    return bytes([tag, 0x80 | len(size)]) + size + body


def _int(value: int) -> bytes:
    return _tlv(0x02, value.to_bytes(value.bit_length() // 8 + 1, "big"))


def _seq(*items: bytes) -> bytes:
    return _tlv(0x30, b"".join(items))


def _oid(dotted: str) -> bytes:
    first, second, *rest = (int(part) for part in dotted.split("."))
    body = bytearray([40 * first + second])
    for value in rest:
        chunk = [value & 0x7F]
        while value > 0x7F:
            value >>= 7
            chunk.append(0x80 | (value & 0x7F))
        body += bytes(reversed(chunk))
    return _tlv(0x06, bytes(body))


def _time(when: datetime.datetime) -> bytes:
    if when.year < 2050:
        return _tlv(0x17, when.strftime("%y%m%d%H%M%SZ").encode())
    return _tlv(0x18, when.strftime("%Y%m%d%H%M%SZ").encode())


def _name(common: str) -> bytes:
    return _seq(_tlv(0x31, _seq(_oid("2.5.4.3"), _tlv(0x0C, common.encode()))))


def _extension(oid: str, value: bytes, critical: bool = False) -> bytes:
    return _seq(_oid(oid), _tlv(0x01, b"\xff") if critical else b"", _tlv(0x04, value))


_SHA256_RSA = _seq(_oid("1.2.840.113549.1.1.11"), b"\x05\x00")
_DIGEST_INFO = bytes.fromhex("3031300d060960864801650304020105000420")
_SMALL_PRIMES = [p for p in range(3, 2000, 2) if all(p % q for q in range(3, int(p ** 0.5) + 1, 2))]


def _probable_prime(n: int, rng: random.Random) -> bool:
    d, s = n - 1, 0
    while d % 2 == 0:
        d, s = d // 2, s + 1
    for _ in range(24):
        x = pow(rng.randrange(2, n - 1), d, n)
        if x in (1, n - 1):
            continue
        for _ in range(s - 1):
            x = pow(x, 2, n)
            if x == n - 1:
                break
        else:
            return False
    return True


def _prime(bits: int, rng: random.Random) -> int:
    while True:
        candidate = rng.getrandbits(bits) | (3 << (bits - 2)) | 1
        if all(candidate % p for p in _SMALL_PRIMES) and _probable_prime(candidate, rng):
            return candidate


class Key:
    """An RSA 2048 key pair."""

    def __init__(self, rng: random.Random) -> None:
        self.e = 65537
        while True:
            p, q = _prime(1024, rng), _prime(1024, rng)
            phi = (p - 1) * (q - 1)
            if p != q and math.gcd(self.e, phi) == 1:
                break
        self.p, self.q, self.n, self.d = p, q, p * q, pow(self.e, -1, phi)
        self.public = _seq(_int(self.n), _int(self.e))
        self.key_id = hashlib.sha1(self.public).digest()

    def sign(self, data: bytes) -> bytes:
        size = (self.n.bit_length() + 7) // 8
        info = _DIGEST_INFO + hashlib.sha256(data).digest()
        block = b"\x00\x01" + b"\xff" * (size - len(info) - 3) + b"\x00" + info
        return pow(int.from_bytes(block, "big"), self.d, self.n).to_bytes(size, "big")

    def pkcs1(self) -> bytes:
        return _seq(*(_int(v) for v in (0, self.n, self.e, self.d, self.p, self.q, self.d % (self.p - 1), self.d % (self.q - 1),
                                         pow(self.q, -1, self.p))))


def certificate(subject: str, key: Key, issuer: str, issuer_key: Key, *, ca: bool, names: tuple[str, ...] = (), serial: int = 1) -> bytes:
    """A DER X.509 v3 certificate of ``key`` for ``subject``, signed by ``issuer_key``."""
    start = datetime.datetime(2020, 1, 1, tzinfo=datetime.timezone.utc)
    end = datetime.datetime(2120, 1, 1, tzinfo=datetime.timezone.utc)
    extensions = [_extension("2.5.29.19", _seq(_tlv(0x01, b"\xff")) if ca else _seq(), critical=True),
                  _extension("2.5.29.15", b"\x03\x02\x01\x06" if ca else b"\x03\x02\x05\xa0", critical=True),
                  _extension("2.5.29.14", _tlv(0x04, key.key_id))]
    if issuer_key is not key:
        extensions.append(_extension("2.5.29.35", _seq(_tlv(0x80, issuer_key.key_id))))
    if names:
        alt = [_tlv(0x87, ipaddress.ip_address(n).packed) if n[0].isdigit() else _tlv(0x82, n.encode()) for n in names]
        extensions.append(_extension("2.5.29.17", _seq(*alt)))
    if not ca:
        extensions.append(_extension("2.5.29.37", _seq(_oid("1.3.6.1.5.5.7.3.1"))))
    tbs = _seq(_tlv(0xA0, _int(2)), _int(serial), _SHA256_RSA, _name(issuer), _seq(_time(start), _time(end)), _name(subject),
               _seq(_seq(_oid("1.2.840.113549.1.1.1"), b"\x05\x00"), _tlv(0x03, b"\x00" + key.public)),
               _tlv(0xA3, _seq(*extensions)))
    return _seq(tbs, _SHA256_RSA, _tlv(0x03, b"\x00" + issuer_key.sign(tbs)))


def pem(label: str, der: bytes) -> str:
    body = base64.encodebytes(der).decode().replace("\n", "")
    lines = [body[i:i + 64] for i in range(0, len(body), 64)]
    return "\n".join([f"-----BEGIN {label}-----", *lines, f"-----END {label}-----", ""])


# --- the servers ---------------------------------------------------------------------------------------------------
class _Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_args) -> None:  # quiet
        pass

    def do_GET(self) -> None:  # noqa: N802 - http.server's name
        hub: LoopbackHub = self.server.hub  # type: ignore[attr-defined]
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
        hub.requests.append({"server": self.server.label, "host": host, "path": self.path,  # type: ignore[attr-defined]
                             "headers": {k.lower(): v for k, v in self.headers.items()}})
        answer = hub.answers.get((host, self.path))
        if answer is None:
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        answer(self)


class _Server(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address) -> None:  # a refused handshake or a dropped line: quiet
        pass


class _Silent:
    """A TCP listener on 127.0.0.1 that takes each connection and sends nothing (a TLS handshake that never ends) until
    ``drop`` closes the connections it holds."""

    def __init__(self) -> None:
        self.socket = socket.create_server(("127.0.0.1", 0))
        self.server_address = self.socket.getsockname()
        self.held: list[socket.socket] = []
        threading.Thread(target=self._take, daemon=True).start()

    def _take(self) -> None:
        while True:
            try:
                connection, _address = self.socket.accept()
            except OSError:
                return
            self.held.append(connection)

    def drop(self) -> None:
        while self.held:
            self.held.pop().close()

    def shutdown(self) -> None:
        self.socket.close()

    def server_close(self) -> None:
        self.drop()


class LoopbackHub:
    """The servers and the name stand-in; ``answers[(host, path)]`` is what a request gets (see ``file``,
    ``redirect``, ``trickle``, ``stall``); ``route = "silent"`` leads the names to the listener that says nothing."""

    def __init__(self, folder: Path) -> None:
        rng = random.SystemRandom()
        authority, server = Key(rng), Key(rng)
        self.ca_file = folder / "ca.pem"
        self.ca_file.write_text(pem("CERTIFICATE", certificate("Continuo test authority", authority, "Continuo test authority",
                                                                authority, ca=True)), encoding="ascii")
        self.requests: list[dict] = []
        self.answers: dict[tuple[str, str], object] = {}
        self.released = threading.Event()
        self.servers: dict[str, _Server] = {}
        signed = certificate("huggingface.co", server, "Continuo test authority", authority, ca=False, names=(*NAMES, "127.0.0.1"), serial=2)
        unsigned = certificate("huggingface.co", server, "huggingface.co", server, ca=False, names=(*NAMES, "127.0.0.1"), serial=3)
        # The private key goes to the temporary folder of this run only, for the servers' own TLS context.
        key_file = folder / "server.key"
        key_file.write_text(pem("RSA " + "PRIVATE KEY", server.pkcs1()), encoding="ascii")
        for label, cert in (("trusted", signed), ("untrusted", unsigned)):
            cert_file = folder / f"{label}.pem"
            cert_file.write_text(pem("CERTIFICATE", cert), encoding="ascii")
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.load_cert_chain(cert_file, key_file)
            self.servers[label] = self._start(label, context)
        self.servers["plain"] = self._start("plain", None)
        self.servers["silent"] = _Silent()  # type: ignore[assignment]
        self.route = "trusted"  # which TLS server the names lead to

    def _start(self, label: str, context: ssl.SSLContext | None) -> _Server:
        server = _Server(("127.0.0.1", 0), _Handler)
        if context is not None:
            server.socket = context.wrap_socket(server.socket, server_side=True)
        server.hub, server.label = self, label  # type: ignore[attr-defined]
        threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
        return server

    def port(self, label: str) -> int:
        return self.servers[label].server_address[1]

    def close(self) -> None:
        self.released.set()
        for server in self.servers.values():
            server.shutdown()
            server.server_close()

    def _known(self, host: str) -> bool:
        host = host.lower().rstrip(".")
        return host in ("huggingface.co", "evilhf.co") or host.endswith(".hf.co") or host.endswith(".huggingface.co")

    @contextlib.contextmanager
    def online(self, **env: str):
        """While inside: the names lead to the servers, every other name fails, no proxy is used and the test's
        authority is the one trusted (``SSL_CERT_FILE``); ``env`` adds variables (HF_TOKEN)."""
        real = socket.getaddrinfo

        def lookup(host, port, *args, **kwargs):
            if isinstance(host, str) and self._known(host):
                label = "plain" if int(port or 0) == 80 else self.route
                return [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("127.0.0.1", self.port(label)))]
            if host in ("127.0.0.1", "localhost"):
                return real(host, port, *args, **kwargs)
            raise socket.gaierror(socket.EAI_NONAME, f"{host} is not reachable in this test")

        kept = {k: v for k, v in os.environ.items() if not k.lower().endswith("_proxy") and k not in ("SSL_CERT_FILE", "SSL_CERT_DIR")}
        with mock.patch.dict(os.environ, {**kept, "no_proxy": "*", "SSL_CERT_FILE": str(self.ca_file), **env}, clear=True), \
                mock.patch.object(socket, "getaddrinfo", lookup):
            yield self

    # --- answers ---------------------------------------------------------------------------------------------------
    @staticmethod
    def redirect(location: str, code: int = 302):
        def answer(handler: _Handler) -> None:
            handler.send_response(code)
            handler.send_header("Location", location)
            handler.send_header("Content-Length", "0")
            handler.end_headers()
        return answer

    @staticmethod
    def file(data: bytes, *, ranges: bool = True, start_at: int | None = None, cut_after: int | None = None):
        """The file's bytes; a Range ``bytes=N-`` gets 206 with its Content-Range (``start_at`` sends another start
        than asked for); ``cut_after`` closes the line after that many bytes of the body."""
        def answer(handler: _Handler) -> None:
            asked = handler.headers.get("Range")
            if ranges and asked and asked.startswith("bytes=") and asked.endswith("-"):
                start = int(asked[6:-1]) if start_at is None else start_at
                body = data[start:]
                handler.send_response(206)
                handler.send_header("Content-Range", f"bytes {start}-{len(data) - 1}/{len(data)}")
            else:
                body = data
                handler.send_response(200)
            handler.send_header("Content-Length", str(len(body)))
            handler.end_headers()
            handler.wfile.write(body if cut_after is None else body[:cut_after])
            handler.wfile.flush()
            if cut_after is not None:
                handler.close_connection = True
                handler.connection.shutdown(socket.SHUT_RDWR)
        return answer

    def trickle(self, data: bytes, every: float):
        """The status line and headers one byte every ``every`` seconds (a padding header makes them long), until the
        test releases the server: the answer's headers are still on their way."""
        def answer(handler: _Handler) -> None:
            head = f"HTTP/1.1 200 OK\r\nContent-Length: {len(data)}\r\nX-Padding: {'x' * 200}\r\n\r\n".encode("ascii")
            for byte in head:
                if self.released.wait(every):
                    break
                handler.wfile.write(bytes([byte]))
                handler.wfile.flush()
            handler.close_connection = True
        return answer

    def stall(self, data: bytes, after: int):
        """The headers and ``after`` bytes, then nothing until the test ends."""
        def answer(handler: _Handler) -> None:
            handler.send_response(200)
            handler.send_header("Content-Length", str(len(data)))
            handler.end_headers()
            handler.wfile.write(data[:after])
            handler.wfile.flush()
            self.released.wait(60)
            handler.close_connection = True
        return answer
