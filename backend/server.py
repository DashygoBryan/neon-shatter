import json
import logging
import mimetypes
import os
import re
import shutil
import socket
import sqlite3
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

from . import catalog
from .repository import Repository
from .validation import (
    APIError,
    CATALOG_ID_PATTERN,
    MAX_BODY_BYTES,
    invalid_json,
    mission_query,
    parse_json,
    validate_action,
    validate_mission,
    validate_no_query,
    validate_preferences,
)


MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
}
API_ROUTES = {
    "/api/health": {"GET": "_health"},
    "/api/preferences": {"GET": "_preferences", "PUT": "_update_preferences"},
    "/api/colony/catalog": {"GET": "_catalog"},
    "/api/colony/state": {"GET": "_colony_state"},
    "/api/colony/reset": {"POST": "_reset_colony"},
    "/api/missions": {"GET": "_missions", "POST": "_create_mission"},
}
UPGRADE_PATH = re.compile(rf"/api/colony/facilities/({CATALOG_ID_PATTERN})/upgrade")
UPGRADE_ROUTE = {"POST": "_upgrade_facility"}
BODY_VALIDATORS = {
    "_update_preferences": validate_preferences,
    "_create_mission": validate_mission,
    "_upgrade_facility": validate_action,
    "_reset_colony": validate_action,
}
INVALID_PERCENT_ESCAPE = re.compile(r"%(?![0-9a-fA-F]{2})")
CONTENT_LENGTH = re.compile(r"[0-9]+")
CHUNK_SIZE = re.compile(rb"[0-9a-fA-F]+")
REJECTION_DRAIN_LIMIT = 2 * MAX_BODY_BYTES
REJECTION_DRAIN_TIMEOUT = 0.25


class Server(ThreadingHTTPServer):
    def __init__(self, config, *, bind_and_activate=True):
        self.repository = Repository(config.db_path)
        self.frontend_dir = config.frontend_dir.resolve()
        super().__init__(
            (config.host, config.port), RequestHandler, bind_and_activate=bind_and_activate
        )


class RequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 10
    _body_consumed = False
    _drain_rejected_body = False

    def __getattr__(self, name):
        # BaseHTTPRequestHandler looks up do_<method> for every valid request.
        if name.startswith("do_"):
            return self._dispatch
        raise AttributeError(name)

    def _dispatch(self):
        # The response closes the connection, including when a body is rejected unread.
        self.close_connection = True
        # Use the raw target because the HTTP parser may collapse leading slashes.
        path, _, query = self.requestline.split()[1].partition("?")
        try:
            if path == "/api" or path.startswith("/api/"):
                self._api(path, query)
            else:
                self._static(path)
        except APIError as exc:
            self._json(exc.status, exc.payload)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            return
        except sqlite3.OperationalError as exc:
            code = getattr(exc, "sqlite_errorcode", None)
            # Python 3.9 exposes the SQLite message but has no error-code attribute.
            busy = (code is not None and (code & 0xFF) in (5, 6)) or str(exc).startswith(
                ("database is locked", "database table is locked", "database schema is locked")
            )
            if busy:
                error = APIError(503, "DATABASE_BUSY", "Database is busy")
                self._json(error.status, error.payload)
            else:
                self._internal_error()
        except Exception:
            self._internal_error()

    def _internal_error(self):
        logging.exception("Request processing failed")
        exc = APIError(500, "INTERNAL_ERROR", "Internal server error")
        self._json(exc.status, exc.payload)

    def send_error(self, code, message=None, explain=None):
        # Preserve the JSON envelope for errors raised by the HTTP parser itself.
        status = HTTPStatus(code)
        error_code = "INTERNAL_ERROR" if status >= 500 else status.name
        exc = APIError(code, error_code, status.phrase)
        self.close_connection = True
        self._json(code, exc.payload)

    def _headers(self, status, content_type, length, *, no_store=False, allow=None):
        headers = getattr(self, "headers", None)
        if status >= 400 and headers is not None and not self._body_consumed:
            self._drain_rejected_body = (
                any(value.strip().lstrip("0") for value in headers.get_all("Content-Length", []))
                or "Transfer-Encoding" in headers
            )
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Connection", "close")
        if no_store:
            self.send_header("Cache-Control", "no-store")
        if allow is not None:
            self.send_header("Allow", allow)
        self.end_headers()

    def finish(self):
        try:
            super().finish()
        finally:
            if self._drain_rejected_body:
                self._finish_rejected_request()

    def _finish_rejected_request(self):
        # Send FIN after the response, then briefly discard in-flight request
        # bytes so closing with an unread receive queue does not reset TCP.
        try:
            self.connection.shutdown(socket.SHUT_WR)
            deadline = time.monotonic() + REJECTION_DRAIN_TIMEOUT
            remaining = REJECTION_DRAIN_LIMIT
            while remaining:
                timeout = deadline - time.monotonic()
                if timeout <= 0:
                    break
                self.connection.settimeout(timeout)
                chunk = self.connection.recv(min(remaining, 8192))
                if not chunk:
                    break
                remaining -= len(chunk)
        except OSError:
            # The peer may have already disconnected or stopped sending.
            pass

    def _json(self, status, payload, *, allow=None):
        encoded = json.dumps(payload, allow_nan=False, separators=(",", ":")).encode("utf-8")
        self._headers(
            status, "application/json; charset=utf-8", len(encoded), no_store=True, allow=allow
        )
        if self.command != "HEAD":
            self.wfile.write(encoded)

    def _method_not_allowed(self, path, methods):
        error = APIError(
            405, "METHOD_NOT_ALLOWED", f"Method {self.command} is not allowed for {path}"
        )
        self._json(error.status, error.payload, allow=", ".join(methods))

    def _api(self, path, query):
        route = API_ROUTES.get(path)
        params = ()
        upgrade = UPGRADE_PATH.fullmatch(path)
        if upgrade:
            route = UPGRADE_ROUTE
            params = (upgrade[1],)
        if route is None:
            raise APIError(404, "NOT_FOUND", "API endpoint not found")
        if self.command not in route:
            self._method_not_allowed(path, route)
            return

        handler = route[self.command]
        validator = BODY_VALIDATORS.get(handler)
        if validator is not None:
            body = self._read_body()
            self._body_consumed = True
            action = validator is validate_action
            data = parse_json(body, allow_empty=action)
            validator(data)
            if not action:
                params = (data,)
        if handler == "_missions":
            params = mission_query(query)
        else:
            validate_no_query(query)
        status, response = getattr(self, handler)(*params)
        self._json(status, response)

    def _read_body(self):
        lengths = self.headers.get_all("Content-Length", [])
        encodings = self.headers.get_all("Transfer-Encoding", [])
        if encodings:
            if lengths or len(encodings) != 1 or encodings[0].strip().lower() != "chunked":
                raise invalid_json()
            return self._read_chunked()
        if not lengths:
            return b""
        if len(lengths) != 1 or not CONTENT_LENGTH.fullmatch(lengths[0].strip()):
            raise invalid_json()
        digits = lengths[0].strip().lstrip("0") or "0"
        if len(digits) > len(str(MAX_BODY_BYTES)) or int(digits) > MAX_BODY_BYTES:
            self._payload_too_large()
        return self._read_exact(int(digits))

    def _read_exact(self, size):
        data = self.rfile.read(size)
        if len(data) != size:
            raise invalid_json()
        return data

    def _read_chunked(self):
        body = bytearray()
        while True:
            line = self.rfile.readline(MAX_BODY_BYTES + 1)
            token = line[:-2].split(b";", 1)[0].strip()
            if not line.endswith(b"\r\n") or not CHUNK_SIZE.fullmatch(token):
                raise invalid_json()
            digits = token.lstrip(b"0") or b"0"
            if len(digits) > len(format(MAX_BODY_BYTES, "x")):
                self._payload_too_large()
            size = int(digits, 16)
            if len(body) + size > MAX_BODY_BYTES:
                self._payload_too_large()
            if size == 0:
                self._read_trailers()
                return body
            body.extend(self._read_exact(size))
            if self._read_exact(2) != b"\r\n":
                raise invalid_json()

    def _read_trailers(self):
        remaining = MAX_BODY_BYTES
        while remaining:
            line = self.rfile.readline(remaining)
            if line == b"\r\n":
                return
            if not line.endswith(b"\r\n") or b":" not in line:
                break
            remaining -= len(line)
        raise invalid_json()

    def _payload_too_large(self):
        raise APIError(413, "PAYLOAD_TOO_LARGE", f"Request body exceeds {MAX_BODY_BYTES} bytes")

    def _health(self):
        return 200, self.server.repository.health()

    def _preferences(self):
        return 200, self.server.repository.get_preferences()

    def _update_preferences(self, data):
        return 200, self.server.repository.update_preferences(data)

    def _catalog(self):
        return 200, catalog.get_catalog()

    def _colony_state(self):
        return 200, self.server.repository.get_colony_state()

    def _upgrade_facility(self, facility_id):
        return 200, self.server.repository.upgrade_facility(facility_id)

    def _reset_colony(self):
        return 200, self.server.repository.reset_colony()

    def _missions(self, limit, sector_id):
        return 200, self.server.repository.list_missions(limit, sector_id)

    def _create_mission(self, data):
        return 201, self.server.repository.create_mission(data)

    def _static(self, path):
        if self.command not in ("GET", "HEAD"):
            self._method_not_allowed(path, ("GET", "HEAD"))
            return
        root = self.server.frontend_dir
        try:
            if INVALID_PERCENT_ESCAPE.search(path):
                raise ValueError("Invalid percent escape")
            decoded = unquote(path, errors="strict")
            if not decoded.startswith("/") or decoded.startswith("//") or ".." in decoded.split("/"):
                raise ValueError("Invalid static path")
            requested = root / ("index.html" if decoded == "/" else decoded.lstrip("/"))
            target = requested.resolve()
            if not target.is_relative_to(root) or not target.is_file():
                raise FileNotFoundError
            source = target.open("rb")
        except (OSError, ValueError, RuntimeError) as exc:
            raise APIError(404, "NOT_FOUND", "Static file not found") from exc
        with source:
            suffix = requested.suffix.lower()
            content_type = MIME_TYPES.get(suffix) or mimetypes.guess_type(requested.name)[0]
            length = os.fstat(source.fileno()).st_size
            self._headers(200, content_type or "application/octet-stream", length)
            if self.command == "GET":
                shutil.copyfileobj(source, self.wfile)
