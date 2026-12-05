import copy
import errno
import http.client
import json
import socket
import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from backend import db
from backend.config import Config
from backend.server import RequestHandler, Server
from backend.validation import APIError, MAX_BODY_BYTES, MAX_SESSION_ID, parse_json, validate_session


DEFAULT_PREFERENCES = {
    "theme": "cyber_cyan_pink", "sound_enabled": True, "volume": 0.75, "screen_shake": 0.7,
}
UPDATED_PREFERENCES = {
    "theme": "aurora_violet_blue", "sound_enabled": True, "volume": 0.55, "screen_shake": 0.4,
}
FIRST_SESSION = {
    "client_session_id": "sess_seed_wave3_001",
    "theme": "cyber_cyan_pink",
    "max_wave": 3,
    "score": 18400,
    "max_combo": 24,
    "duration_sec": 115,
    "shattered_total": 48,
    "crystals": {"glass_shard": 32, "prism_block": 10, "titan_core": 3, "nova_core": 3},
    "gestures": {"smash": 14, "slash": 26, "shockwave": 4},
}
UPDATED_SESSION = {
    "client_session_id": "sess_seed_wave3_001",
    "theme": "aurora_violet_blue",
    "max_wave": 4,
    "score": 26800,
    "max_combo": 31,
    "duration_sec": 150,
    "shattered_total": 67,
    "crystals": {"glass_shard": 44, "prism_block": 14, "titan_core": 5, "nova_core": 4},
    "gestures": {"smash": 20, "slash": 36, "shockwave": 6},
}
SECOND_SESSION = {
    "client_session_id": "sess_seed_wave5_002",
    "theme": "lava_amber",
    "max_wave": 5,
    "score": 48600,
    "max_combo": 42,
    "duration_sec": 160,
    "shattered_total": 77,
    "crystals": {"glass_shard": 50, "prism_block": 16, "titan_core": 6, "nova_core": 5},
    "gestures": {"smash": 24, "slash": 41, "shockwave": 8},
}
INVALID_SESSION = {
    "client_session_id": "sess_invalid_sum_001",
    "theme": "cyber_cyan_pink",
    "max_wave": 0,
    "score": 1000,
    "max_combo": 5,
    "duration_sec": 30,
    "shattered_total": 10,
    "crystals": {"glass_shard": 5, "prism_block": 2, "titan_core": 1, "nova_core": 0},
    "gestures": {"smash": 3, "slash": 4, "shockwave": 1},
}
STATIC_FILES = {
    "/": ("index.html", "text/html; charset=utf-8", b"<title>Neon Shatter</title>"),
    "/js/main.js": ("js/main.js", "application/javascript; charset=utf-8", b"export {};"),
    "/js/helper.mjs": ("js/helper.mjs", "application/javascript; charset=utf-8", b"export {};"),
    "/main.css": ("main.css", "text/css; charset=utf-8", b"body {}"),
    "/data.json": ("data.json", "application/json; charset=utf-8", b"{}"),
    "/icon.svg": ("icon.svg", "image/svg+xml", b"<svg/>"),
}


def make_frontend(directory):
    for filename, _, contents in STATIC_FILES.values():
        path = directory / filename
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(contents)
    outside = directory.parent / "outside.txt"
    outside.write_bytes(b"Outside the frontend")
    (directory / "outside-link").symlink_to(outside)


class ContractAssertions:
    """Shared frozen examples for the in-process and subprocess HTTP tests."""

    def connection(self):
        return closing(http.client.HTTPConnection(*self.address, timeout=5))

    def request(self, method, path, *, payload=None, body=None, headers=None, encode_chunked=False):
        headers = dict(headers or {})
        if payload is not None:
            body = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = "application/json"
        with self.connection() as connection:
            try:
                connection.request(method, path, body=body, headers=headers, encode_chunked=encode_chunked)
            except OSError as exc:
                if body is None or exc.errno not in (errno.EPIPE, errno.ECONNRESET, errno.ENOTCONN):
                    raise
                # The server may finish an early rejection while the body is still being sent.
            with connection.getresponse() as response:
                return response.status, response.headers, response.read()

    def api(self, method, path, expected_status, **request):
        status, headers, raw = self.request(method, path, **request)
        self.assertEqual(status, expected_status, (method, path, raw[:200]))
        self.assertEqual(headers["Content-Type"], "application/json; charset=utf-8")
        self.assertEqual(headers["Cache-Control"], "no-store")
        return json.loads(raw), headers

    def error(self, method, path, status, code, message=None, details=None, **request):
        result, headers = self.api(method, path, status, **request)
        self.assertEqual(set(result), {"error"})
        error = result["error"]
        self.assertEqual(set(error), {"code", "message", "details"})
        self.assertEqual(error["code"], code)
        self.assertIsInstance(error["message"], str)
        self.assertIsInstance(error["details"], dict)
        if message is not None:
            self.assertEqual(error["message"], message)
        if details is not None:
            self.assertEqual(error["details"], details)
        return headers

    def utc_time(self, value):
        self.assertRegex(value, r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$")
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)

    def preferences(self, method, expected, **request):
        result, _ = self.api(method, "/api/preferences", 200, **request)
        self.assertIs(result["sound_enabled"], expected["sound_enabled"])
        self.assertEqual(result, dict(expected, updated_at=result["updated_at"]))
        self.utc_time(result["updated_at"])
        return result

    def assert_session(self, result, session_id, payload, previous=None):
        created = self.utc_time(result["created_at"])
        updated = self.utc_time(result["updated_at"])
        self.assertGreaterEqual(updated, created)
        self.assertEqual(result["played_date"], created.astimezone().date().isoformat())
        self.assertEqual(
            result,
            dict(payload, id=session_id, played_date=result["played_date"],
                 created_at=result["created_at"], updated_at=result["updated_at"]),
        )
        if previous is None:
            self.assertEqual(created, updated)
        else:
            for name in ("id", "client_session_id", "played_date", "created_at"):
                self.assertEqual(result[name], previous[name])

    def ex_h1(self):
        result, _ = self.api("GET", "/api/health", 200)
        self.assertEqual(result, {
            "status": "ok", "database": "ok", "schema_version": 1, "timestamp": result["timestamp"],
        })
        self.utc_time(result["timestamp"])

    def ex_p1(self):
        return self.preferences("GET", DEFAULT_PREFERENCES)

    def ex_p2(self):
        updated = self.preferences("PUT", UPDATED_PREFERENCES, payload=UPDATED_PREFERENCES)
        self.assertEqual(self.preferences("GET", UPDATED_PREFERENCES), updated)
        return updated

    def ex_s1(self):
        result, _ = self.api("POST", "/api/sessions", 201, payload=FIRST_SESSION)
        self.assert_session(result, 1, FIRST_SESSION)
        return result

    def ex_s2(self, first):
        result, _ = self.api("PUT", "/api/sessions/1", 200, payload=UPDATED_SESSION)
        self.assert_session(result, 1, UPDATED_SESSION, previous=first)
        return result

    def ex_s3(self):
        result, _ = self.api("POST", "/api/sessions", 201, payload=SECOND_SESSION)
        self.assert_session(result, 2, SECOND_SESSION)
        return result

    def ex_s4(self, first, second):
        result, _ = self.api("GET", "/api/sessions?limit=10", 200)
        self.assertEqual(result, {"items": [second, first], "total": 2, "limit": 10})
        self.assertEqual(self.api("GET", "/api/sessions/1", 200)[0], first)

    def summary(self):
        before = date.today()
        result, _ = self.api("GET", "/api/stats/summary", 200)
        self.assertIn(result["today_date"], {before.isoformat(), date.today().isoformat()})
        return result

    def ex_s5(self, first, second):
        result = self.summary()
        today = result["today_date"]
        self.assertEqual(result, {
            "total_sessions": 2,
            "total_shattered": 144,
            "today_shattered": sum(
                row["shattered_total"] for row in (first, second) if row["played_date"] == today
            ),
            "total_duration_sec": 310,
            "best_score": 48600,
            "best_combo": 42,
            "best_wave": 5,
            "crystals": {"glass_shard": 94, "prism_block": 30, "titan_core": 11, "nova_core": 9},
            "gestures": {"smash": 44, "slash": 77, "shockwave": 14},
            "today_date": today,
        })
        return result

    def ex_s6(self, saved_preferences):
        self.assertEqual(self.api("DELETE", "/api/sessions", 200)[0], {"deleted_count": 2})
        summary = self.summary()
        self.assertEqual(summary, {
            "total_sessions": 0, "total_shattered": 0, "today_shattered": 0,
            "total_duration_sec": 0, "best_score": 0, "best_combo": 0, "best_wave": 0,
            "crystals": {"glass_shard": 0, "prism_block": 0, "titan_core": 0, "nova_core": 0},
            "gestures": {"smash": 0, "slash": 0, "shockwave": 0},
            "today_date": summary["today_date"],
        })
        self.assertEqual(
            self.api("GET", "/api/sessions?limit=10", 200)[0],
            {"items": [], "total": 0, "limit": 10},
        )
        self.assertEqual(self.preferences("GET", UPDATED_PREFERENCES), saved_preferences)

    def ex_e1(self):
        self.error(
            "POST", "/api/sessions", 400, "INVALID_JSON",
            "Request body must be a valid JSON object", {}, body=b"{bad json",
        )

    def ex_e2(self):
        self.error(
            "PUT", "/api/preferences", 400, "VALIDATION_ERROR", "Validation failed",
            {"theme": "must be one of: cyber_cyan_pink, aurora_violet_blue, lava_amber",
             "sound_enabled": "must be a boolean", "volume": "must be a number between 0.0 and 1.0"},
            payload={"theme": "neon_invalid", "sound_enabled": 1, "volume": 1.5},
        )
        for payload in ({}, {"foo": "bar"}):
            self.error("PUT", "/api/preferences", 400, "VALIDATION_ERROR", payload=payload)

    def ex_e3(self):
        self.error(
            "POST", "/api/sessions", 400, "VALIDATION_ERROR", "Validation failed",
            {"max_wave": "must be an integer between 1 and 9999",
             "shattered_total": "must equal the sum of crystals (8)"},
            payload=INVALID_SESSION,
        )

    def ex_e4(self):
        self.error(
            "POST", "/api/sessions", 409, "DUPLICATE_SESSION",
            "Session with this client_session_id already exists",
            {"client_session_id": FIRST_SESSION["client_session_id"]}, payload=FIRST_SESSION,
        )

    def ex_e5(self):
        for method, request in (("GET", {}), ("PUT", {"payload": UPDATED_SESSION})):
            self.error(
                method, "/api/sessions/99999", 404, "SESSION_NOT_FOUND",
                "Session 99999 not found", {}, **request,
            )
        self.error("GET", "/api/unknown", 404, "NOT_FOUND", "API endpoint not found", {})

    def ex_e6(self):
        for method, path, allow in (
            ("DELETE", "/api/preferences", "GET, PUT"),
            ("POST", "/api/health", "GET"),
        ):
            headers = self.error(
                method, path, 405, "METHOD_NOT_ALLOWED",
                f"Method {method} is not allowed for {path}", {},
            )
            self.assertEqual(headers["Allow"], allow)

    def ex_e7(self):
        for query in ("limit=0", "limit=abc", "limit=100"):
            self.error(
                "GET", "/api/sessions?" + query, 400, "INVALID_QUERY", "Invalid query parameter",
                {"limit": "must be an integer between 1 and 50"},
            )

    def assert_static(self):
        for path, (_, content_type, contents) in STATIC_FILES.items():
            for method in ("GET", "HEAD"):
                status, headers, body = self.request(method, path)
                self.assertEqual(status, 200, path)
                self.assertEqual(headers["Content-Type"], content_type)
                self.assertEqual(headers["Content-Length"], str(len(contents)))
                self.assertEqual(body, contents if method == "GET" else b"")
        for path in ("/../outside.txt", "/%2e%2e/outside.txt", "/outside-link", "/missing", "/js/"):
            status, _, _ = self.request("GET", path)
            self.assertEqual(status, 404, path)
        status, headers, _ = self.request("POST", "/")
        self.assertEqual(status, 405)
        self.assertEqual(headers["Allow"], "GET, HEAD")

    def assert_rejection_before_body(self):
        body = b"x" * (MAX_BODY_BYTES + 1)
        for method, path, status, code in (
            ("PUT", "/api/unknown", 404, "NOT_FOUND"),
            ("POST", "/api/health", 405, "METHOD_NOT_ALLOWED"),
            ("PUT", "/api/preferences", 413, "PAYLOAD_TOO_LARGE"),
        ):
            with self.connection() as connection:
                connection.putrequest(method, path)
                connection.putheader("Content-Length", str(len(body)))
                connection.endheaders()
                transport = connection.sock
                with closing(http.client.HTTPResponse(transport, method=method)) as response:
                    response.begin()
                    self.assertEqual(response.status, status)
                    transport.sendall(body)
                    transport.shutdown(socket.SHUT_WR)
                    self.assertEqual(response.headers["Connection"], "close")
                    self.assertEqual(response.headers["Content-Type"], "application/json; charset=utf-8")
                    self.assertEqual(json.loads(response.read())["error"]["code"], code)


class QuietHandler(RequestHandler):
    def log_request(self, code="-", size="-"):
        pass


class TestAPI(ContractAssertions, unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        directory = Path(temporary.name)
        self.db_path = directory / "data" / "test.db"
        frontend = directory / "frontend"
        make_frontend(frontend)
        db.init_db(self.db_path)
        self.server = Server(
            Config("127.0.0.1", 0, self.db_path, frontend), bind_and_activate=False
        )
        self.addCleanup(self.server.server_close)
        self.server.RequestHandlerClass = QuietHandler

    @contextmanager
    def connection(self):
        # Exercise the actual HTTP parser and handler without opening a listening port.
        client, peer = socket.socketpair()
        with client, peer:
            client.settimeout(5)
            client.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 2 * MAX_BODY_BYTES)
            connection = http.client.HTTPConnection("127.0.0.1", timeout=5)
            connection.sock = client

            def serve_request():
                try:
                    self.server.finish_request(peer, ("127.0.0.1", 0))
                finally:
                    self.server.shutdown_request(peer)

            worker = threading.Thread(target=serve_request)
            worker.start()
            try:
                with closing(connection):
                    yield connection
            finally:
                worker.join()

    def test_ex_h1_health(self):
        self.ex_h1()

    def test_ex_p1_p2_preferences(self):
        self.ex_p1()
        self.ex_p2()

    def test_ex_s1_to_s6_session_lifecycle(self):
        saved_preferences = self.ex_p2()
        first = self.ex_s2(self.ex_s1())
        second = self.ex_s3()
        self.ex_s4(first, second)
        self.ex_s5(first, second)
        self.ex_s6(saved_preferences)
        result, _ = self.api("POST", "/api/sessions", 201, payload=FIRST_SESSION)
        self.assert_session(result, 3, FIRST_SESSION)
        self.assertEqual(self.api("DELETE", "/api/sessions", 200)[0], {"deleted_count": 1})
        self.assertEqual(self.api("DELETE", "/api/sessions", 200)[0], {"deleted_count": 0})

    def test_ex_e1_invalid_json(self):
        self.ex_e1()

    def test_ex_e2_invalid_preferences(self):
        self.ex_e2()

    def test_ex_e3_invalid_session(self):
        self.ex_e3()

    def test_ex_e4_duplicate_session(self):
        self.ex_s1()
        self.ex_e4()

    def test_ex_e5_missing_routes_and_rows(self):
        self.ex_e5()

    def test_ex_e6_disallowed_methods(self):
        self.ex_e6()

    def test_ex_e7_invalid_queries(self):
        self.ex_e7()

    def test_static_mime_methods_and_path_containment(self):
        self.assert_static()

    def test_partial_preferences_and_numeric_endpoints(self):
        self.ex_p1()
        self.preferences("PUT", dict(DEFAULT_PREFERENCES, sound_enabled=False, volume=0),
                         payload={"sound_enabled": False, "volume": 0})
        self.preferences("PUT", dict(DEFAULT_PREFERENCES, sound_enabled=False, volume=0, screen_shake=1),
                         payload={"screen_shake": 1})

    def test_strict_json_and_python_numeric_types(self):
        for raw in (b"", b"[]", b'"text"', b"null", b"1", b"true", b'{"a":"\xff"}',
                    b'{"volume":NaN}', b'{"volume":Infinity}', b'{"volume":-Infinity}'):
            with self.subTest(raw=raw):
                self.error("PUT", "/api/preferences", 400, "INVALID_JSON", body=raw)
        for raw in (b'{"volume":1e400}', b'{"screen_shake":-1e400}', b'{"volume":true}',
                    b'{"sound_enabled":0}', b'{"sound_enabled":"true"}',
                    b'{"volume":' + b"9" * 5000 + b"}"):
            with self.subTest(raw=raw[:64]):
                self.error("PUT", "/api/preferences", 400, "VALIDATION_ERROR", body=raw)
        for value in (True, 1.0, -1, 10 ** 500, "1"):
            with self.subTest(value_type=type(value)):
                self.error("POST", "/api/sessions", 400, "VALIDATION_ERROR",
                           payload=dict(FIRST_SESSION, score=value))
        raw = json.dumps(dict(FIRST_SESSION, score="HUGE")).encode().replace(b'"HUGE"', b"9" * 5000)
        self.error("POST", "/api/sessions", 400, "VALIDATION_ERROR", body=raw)

    def test_310_digit_integer_is_a_field_validation_error(self):
        # A 310-digit integer overflows a float, but remains valid JSON.
        digits = b"9" * 310
        self.error(
            "PUT", "/api/preferences", 400, "VALIDATION_ERROR", "Validation failed",
            {"volume": "must be a number between 0.0 and 1.0"},
            body=b'{"volume":' + digits + b"}",
        )
        snapshot = json.dumps(dict(FIRST_SESSION, score="HUGE")).encode("utf-8")
        self.error(
            "POST", "/api/sessions", 400, "VALIDATION_ERROR", "Validation failed",
            {"score": "must be an integer between 0 and 999999999"},
            body=snapshot.replace(b'"HUGE"', digits),
        )

    def test_payload_limit_and_error_priority(self):
        exactly = b'{"volume":0.5}'.ljust(MAX_BODY_BYTES)
        invalid = b"x" * MAX_BODY_BYTES
        self.api("PUT", "/api/preferences", 200, body=exactly)
        self.error("PUT", "/api/preferences", 400, "INVALID_JSON", body=invalid)
        self.error("PUT", "/api/preferences", 413, "PAYLOAD_TOO_LARGE", body=exactly + b" ")
        self.error("PUT", "/api/preferences", 413, "PAYLOAD_TOO_LARGE", body=b"",
                   headers={"Content-Length": "9" * 5000})
        self.error("POST", "/api/health", 405, "METHOD_NOT_ALLOWED", body=invalid + b"x")
        self.error("PUT", "/api/unknown", 404, "NOT_FOUND", body=invalid + b"x")
        self.error("PUT", "/api/sessions/0", 404, "NOT_FOUND", body=invalid + b"x")
        self.error("PUT", "/api/sessions/99999", 413, "PAYLOAD_TOO_LARGE", body=invalid + b"x")
        self.error("PUT", "/api/sessions/99999", 400, "INVALID_JSON", body=invalid)
        self.error("PUT", "/api/sessions/99999", 400, "VALIDATION_ERROR", payload={})
        self.ex_s1()
        self.error("POST", "/api/sessions", 400, "VALIDATION_ERROR", payload=dict(FIRST_SESSION, score=-1))
        self.ex_e4()

    def test_rejection_responds_before_draining_request_body(self):
        self.assert_rejection_before_body()

    def test_chunked_body_limit(self):
        exactly = b'{"volume":0.5}'.ljust(MAX_BODY_BYTES)
        self.api("PUT", "/api/preferences", 200, body=iter((exactly[:8], exactly[8:])),
                 encode_chunked=True)
        self.error("PUT", "/api/preferences", 413, "PAYLOAD_TOO_LARGE",
                   body=b"10000\r\n" + exactly + b"\r\n1\r\n",
                   headers={"Transfer-Encoding": "chunked"})
        self.error("PUT", "/api/preferences", 400, "INVALID_JSON",
                   body=b"1\r\nx\r\nZ\r\n", headers={"Transfer-Encoding": "chunked"})

    def test_path_id_and_method_boundaries(self):
        first = self.ex_s1()
        for value in ("0", "-1", "+1", "1.0", "1/2", "1/", "%31", "%EF%BC%91",
                      str(MAX_SESSION_ID + 1), "9" * 5000):
            with self.subTest(value=value[:64]):
                self.error("GET", "/api/sessions/" + value, 404, "NOT_FOUND")
        self.error("GET", f"/api/sessions/{MAX_SESSION_ID}", 404, "SESSION_NOT_FOUND")
        self.assertEqual(self.api("GET", "/api/sessions/0001", 200)[0], first)
        self.error("GET", "/api", 404, "NOT_FOUND")
        for path, allow in (("/api/sessions", "GET, POST, DELETE"), ("/api/sessions/1", "GET, PUT"),
                            ("/api/stats/summary", "GET")):
            headers = self.error("CUSTOM", path, 405, "METHOD_NOT_ALLOWED")
            self.assertEqual(headers["Allow"], allow)
        status, headers, raw = self.request("HEAD", "/api/health")
        self.assertEqual((status, headers["Allow"], headers["Cache-Control"], raw),
                         (405, "GET", "no-store", b""))

    def test_query_defaults_and_strict_parameters(self):
        first = self.ex_s1()
        second = self.ex_s3()
        for suffix, limit, rows in (("", 10, [second, first]), ("?limit=1", 1, [second]),
                                     ("?limit=50", 50, [second, first])):
            result, _ = self.api("GET", "/api/sessions" + suffix, 200)
            self.assertEqual(result, {"items": rows, "limit": limit, "total": 2})
        for query in ("limit", "limit=", "limit=1&limit=2", "limit=1&foo=2", "foo",
                      "limit=51", "limit=-1", "limit=%2B1", "limit=%EF%BC%91", "limit=1.0",
                      "limit=1;foo=1", "limit=" + "9" * 5000):
            with self.subTest(query=query[:64]):
                self.error("GET", "/api/sessions?" + query, 400, "INVALID_QUERY")

    def test_write_rejects_read_only_unknown_and_incomplete_objects(self):
        for name in ("id", "created_at", "updated_at", "played_date", "unexpected"):
            with self.subTest(field=name):
                self.error("PUT", "/api/preferences", 400, "VALIDATION_ERROR",
                           payload={"volume": 1, name: "value"})
                self.error("POST", "/api/sessions", 400, "VALIDATION_ERROR",
                           payload=dict(FIRST_SESSION, **{name: "value"}))
                self.error("PUT", "/api/sessions/1", 400, "VALIDATION_ERROR",
                           payload=dict(UPDATED_SESSION, **{name: "value"}))
        for payload in ({}, dict(FIRST_SESSION, crystals=[]), dict(FIRST_SESSION, crystals={}),
                        dict(FIRST_SESSION, gestures={}),
                        dict(FIRST_SESSION, crystals=dict(FIRST_SESSION["crystals"], extra=0)),
                        dict(FIRST_SESSION, gestures=dict(FIRST_SESSION["gestures"], extra=0))):
            self.error("POST", "/api/sessions", 400, "VALIDATION_ERROR", payload=payload)

    def test_full_snapshot_can_omit_client_id_but_cannot_change_it(self):
        first = self.ex_s1()
        self.error("PUT", "/api/sessions/1", 400, "VALIDATION_ERROR",
                   payload=dict(UPDATED_SESSION, client_session_id="other_client"))
        self.error("PUT", "/api/sessions/1", 400, "VALIDATION_ERROR", payload={"score": 12})
        self.assertEqual(self.api("GET", "/api/sessions/1", 200)[0], first)
        snapshot = dict(UPDATED_SESSION)
        del snapshot["client_session_id"]
        self.error("POST", "/api/sessions", 400, "VALIDATION_ERROR", payload=snapshot)
        result, _ = self.api("PUT", "/api/sessions/1", 200, payload=snapshot)
        self.assert_session(result, 1, UPDATED_SESSION, previous=first)

    def test_summary_separates_historical_and_local_date_counters(self):
        first = self.ex_s1()
        second = self.ex_s3()
        earlier = date.fromisoformat(first["played_date"]) - timedelta(days=1)
        with closing(db.get_connection(self.db_path)) as connection, db.transaction(connection, write=True):
            connection.execute("UPDATE sessions SET played_date = ? WHERE id = 1", (earlier.isoformat(),))
        result = self.summary()
        self.assertEqual(result["total_shattered"], 125)
        self.assertEqual(result["today_shattered"],
                         77 if second["played_date"] == result["today_date"] else 0)

    def test_equal_creation_times_sort_by_id_and_survive_reinitialization(self):
        first = self.ex_s1()
        second = self.ex_s3()
        preferences = self.ex_p2()
        with closing(db.get_connection(self.db_path)) as connection, db.transaction(connection, write=True):
            connection.execute(
                "UPDATE sessions SET created_at = ?, updated_at = ?, played_date = ? WHERE id = 2",
                (first["created_at"], first["updated_at"], first["played_date"]),
            )
        second.update({name: first[name] for name in ("created_at", "updated_at", "played_date")})
        db.init_db(self.db_path)
        self.ex_s4(first, second)
        self.assertEqual(self.preferences("GET", UPDATED_PREFERENCES), preferences)

    def test_concurrent_duplicate_creates_only_one_row(self):
        def create(_):
            return self.request("POST", "/api/sessions", payload=FIRST_SESSION)[0]

        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(sorted(pool.map(create, range(4))), [201, 409, 409, 409])
        self.assertEqual(self.summary()["total_sessions"], 1)

    def test_database_failure_has_json_envelope(self):
        with patch("backend.repository.get_connection", side_effect=sqlite3.OperationalError("private")):
            with self.assertLogs(level="ERROR"):
                self.error("GET", "/api/health", 500, "INTERNAL_ERROR", "Internal server error", {})


class TestDatabase(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "nested" / "test.db"

    def test_migration_pragmas_schema_and_repair(self):
        db.init_db(self.path)
        with closing(db.get_connection(self.path)) as connection:
            self.assertEqual(connection.execute("PRAGMA journal_mode").fetchone()[0], "wal")
            self.assertEqual(connection.execute("PRAGMA foreign_keys").fetchone()[0], 1)
            self.assertEqual(connection.execute("PRAGMA busy_timeout").fetchone()[0], 5000)
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 1)
            names = {row[0] for row in connection.execute("SELECT name FROM sqlite_master")}
            self.assertTrue({"sessions", "preferences", "idx_sessions_created_at",
                             "idx_sessions_played_date"} <= names)
            with self.assertRaises(sqlite3.IntegrityError):
                connection.execute("INSERT INTO preferences (id, updated_at) VALUES (2, 'unused')")
            connection.execute("UPDATE preferences SET volume = 0.3")
        db.init_db(self.path)
        with closing(db.get_connection(self.path)) as connection:
            self.assertEqual(connection.execute("SELECT volume FROM preferences").fetchone()[0], 0.3)
            connection.execute("DELETE FROM preferences")
            connection.execute("PRAGMA user_version = 2")
        db.init_db(self.path)
        with closing(db.get_connection(self.path)) as connection:
            self.assertEqual(connection.execute("SELECT volume FROM preferences").fetchone()[0], 0.75)
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 2)

    def test_failed_migration_rolls_back_ddl_and_version(self):
        with patch.object(db, "SCHEMA_V1", (*db.SCHEMA_V1, "CREATE INDEX invalid_sql")):
            with self.assertRaises(sqlite3.OperationalError):
                db.init_db(self.path)
        with closing(db.get_connection(self.path)) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 0)
            self.assertEqual(connection.execute("SELECT name FROM sqlite_master").fetchall(), [])
        db.init_db(self.path)


class TestValidation(unittest.TestCase):
    def test_json_preserves_huge_integer_and_rejects_invalid_utf8(self):
        self.assertEqual(parse_json(b'{"v":' + b"1" + b"0" * 5000 + b"}")["v"], 10 ** 5000)
        with self.assertRaises(APIError) as error:
            parse_json(b'{"v":"\xff"}')
        self.assertEqual(error.exception.payload["error"]["code"], "INVALID_JSON")

    def test_session_field_limits(self):
        upper = dict(FIRST_SESSION, client_session_id="x" * 64, max_wave=9999, score=999999999,
                     max_combo=999999, duration_sec=86400, shattered_total=999999,
                     crystals={"glass_shard": 999999, "prism_block": 0, "titan_core": 0, "nova_core": 0},
                     gestures={"smash": 999999, "slash": 999999, "shockwave": 999999})
        lower = dict(FIRST_SESSION, client_session_id="az09AZ_-", max_wave=1, score=0,
                     max_combo=0, duration_sec=0, shattered_total=0,
                     crystals=dict.fromkeys(FIRST_SESSION["crystals"], 0),
                     gestures=dict.fromkeys(FIRST_SESSION["gestures"], 0))
        for valid in (lower, upper):
            validate_session(valid, creating=True)
        for name, value in (("client_session_id", "x" * 65), ("client_session_id", "x" * 7),
                            ("client_session_id", "abcdefgh\n"), ("client_session_id", "abcdefgh/"),
                            ("max_wave", 10000), ("score", 1000000000), ("max_combo", 1000000),
                            ("duration_sec", 86401), ("shattered_total", 1000000)):
            with self.subTest(field=name, value=value):
                with self.assertRaises(APIError) as error:
                    validate_session(dict(upper, **{name: value}), creating=True)
                self.assertIn(name, error.exception.payload["error"]["details"])
        for group, field in (("crystals", "glass_shard"), ("gestures", "smash")):
            for value in (1000000, -1, True, 0.0):
                data = copy.deepcopy(lower)
                data[group][field] = value
                with self.assertRaises(APIError) as error:
                    validate_session(data, creating=True)
                self.assertIn(group + "." + field, error.exception.payload["error"]["details"])
