#!/usr/bin/env python3
"""Local web server for FlexiSender, with a bridge to the controller's FTP server.

A browser cannot open an FTP connection. This script serves flexisender.html on
this computer and passes file requests from the page on to grblHAL over FTP.

    python3 flexisender_server.py [--port 8080]

It needs only the Python standard library. It listens on this computer only.
"""
import argparse
import ftplib
import io
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

PAGE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "flexisender.html")
HOSTED_ORIGIN = "https://expatria-technologies.github.io"
MAX_FILE = 1024 * 1024
FTP_TIMEOUT = 10

# The FTP server in grblHAL handles one transfer at a time.
ftp_lock = threading.Lock()


class BadRequest(Exception):
    pass


def ftp_open(query):
    host = query.get("host", "")
    if not host:
        raise BadRequest("No FTP host given")
    try:
        port = int(query.get("port") or 21)
    except ValueError:
        raise BadRequest("The FTP port must be a number")
    ftp = ftplib.FTP(timeout=FTP_TIMEOUT)
    ftp.connect(host, port)
    ftp.login()
    ftp.cwd(query.get("dir") or "/")
    return ftp


def ftp_list(query):
    with ftp_open(query) as ftp:
        try:
            return sorted(name.rsplit("/", 1)[-1] for name in ftp.nlst())
        except ftplib.error_perm as e:
            if str(e).startswith("550"):  # Some servers report an empty folder this way
                return []
            raise


def file_name(query):
    name = query.get("name", "")
    if not name or name in (".", "..") or any(c in name for c in "/\\\r\n\0"):
        raise BadRequest("Bad file name")
    return name


def ftp_read(query):
    data = io.BytesIO()
    with ftp_open(query) as ftp:
        ftp.retrbinary("RETR " + file_name(query), data.write)
    return data.getvalue()


def ftp_write(query, data):
    """Upload a file, then read it back to check that it arrived whole."""
    name = file_name(query)
    check = io.BytesIO()
    with ftp_open(query) as ftp:
        ftp.storbinary("STOR " + name, io.BytesIO(data))
        ftp.retrbinary("RETR " + name, check.write)
    if check.getvalue() != data:
        raise OSError("%s does not match after upload. Upload it again." % name)


class Handler(BaseHTTPRequestHandler):
    def origin_ok(self):
        """Keep other web pages, and names pointed at this computer, away from the bridge."""
        port = self.server.server_port
        local = {"localhost:%d" % port, "127.0.0.1:%d" % port}
        if self.headers.get("Host") not in local:
            return False
        origin = self.headers.get("Origin")
        return origin is None or origin == HOSTED_ORIGIN or origin in {"http://" + h for h in local}

    def reply(self, status, body=b"", content_type="application/json"):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(status)
        if self.headers.get("Origin") == HOSTED_ORIGIN:
            self.send_header("Access-Control-Allow-Origin", HOSTED_ORIGIN)
            self.send_header("Access-Control-Allow-Methods", "GET, PUT")
            self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Vary", "Origin")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_request(self):
        if not self.origin_ok():
            self.reply(403, {"error": "Not allowed from this page"})
            return
        url = urlsplit(self.path)
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        route = (self.command, url.path)
        try:
            if route in (("GET", "/"), ("GET", "/flexisender.html")):
                with open(PAGE, "rb") as f:
                    self.reply(200, f.read(), "text/html; charset=utf-8")
            elif route == ("GET", "/api/ping"):
                self.reply(200, {"app": "flexisender"})
            elif route == ("GET", "/api/ftp/list"):
                with ftp_lock:
                    files = ftp_list(query)
                self.reply(200, {"files": files})
            elif route == ("GET", "/api/ftp/file"):
                with ftp_lock:
                    data = ftp_read(query)
                self.reply(200, data, "text/plain; charset=utf-8")
            elif route == ("PUT", "/api/ftp/file"):
                length = int(self.headers.get("Content-Length") or 0)
                if length > MAX_FILE:
                    raise BadRequest("The file is too large")
                data = self.rfile.read(length)
                with ftp_lock:
                    ftp_write(query, data)
                self.reply(200, {"size": len(data)})
            else:
                self.reply(404, {"error": "Not found"})
        except BadRequest as e:
            self.reply(400, {"error": str(e)})
        except (OSError, EOFError, ftplib.Error) as e:
            self.reply(502, {"error": "FTP: " + (str(e) or type(e).__name__)})

    do_GET = do_PUT = handle_request

    def do_OPTIONS(self):
        self.reply(204 if self.origin_ok() else 403)

    def log_message(self, fmt, *args):
        if self.path.startswith("/api/ftp"):
            super().log_message(fmt, *args)


def main():
    parser = argparse.ArgumentParser(description="Serve FlexiSender and bridge it to the controller's FTP server.")
    parser.add_argument("--port", type=int, default=8080, help="web server port (default 8080)")
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print("FlexiSender is at http://localhost:%d/  (Ctrl+C to stop)" % args.port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
