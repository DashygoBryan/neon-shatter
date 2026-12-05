import os
import re
import signal
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from contextlib import closing, contextmanager
from pathlib import Path

from backend.config import ROOT
from backend.tests.test_api import ContractAssertions, make_frontend


@contextmanager
def running_app(directory, db_path, frontend):
    env = dict(os.environ, HOST="127.0.0.1", PORT="0",
               DB_PATH=str(db_path), FRONTEND_DIR=str(frontend))
    log_path = directory / "server.log"
    with log_path.open("wb") as log:
        process = subprocess.Popen(
            [sys.executable, "-m", "backend.app"],
            cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT,
        )
        try:
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline and process.poll() is None:
                output = log_path.read_text(encoding="utf-8", errors="replace")
                ready = re.search(r"^Listening on (127\.0\.0\.1):([0-9]+)$", output, re.MULTILINE)
                if ready:
                    yield ready[1], int(ready[2])
                    break
                time.sleep(0.02)
            else:
                raise RuntimeError("Server startup failed or timed out")
        except Exception as exc:
            output = log_path.read_text(encoding="utf-8", errors="replace")
            raise RuntimeError(f"{exc}\nServer output:\n{output}") from exc
        finally:
            if process.poll() is None:
                process.send_signal(signal.SIGINT)
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
            if sys.exc_info()[0] is None and process.returncode != 0:
                output = log_path.read_text(encoding="utf-8", errors="replace")
                raise RuntimeError(f"Server exited with {process.returncode}\n{output}")


class SmokeTest(ContractAssertions, unittest.TestCase):
    def run_smoke(self):
        with tempfile.TemporaryDirectory(prefix="neon-shatter-") as temp:
            directory = Path(temp)
            db_path = directory / "data" / "neon_shatter.db"
            frontend = directory / "frontend"
            make_frontend(frontend)
            self.assertFalse(db_path.parent.exists())

            with running_app(directory, db_path, frontend) as self.address:
                self.ex_h1()
                self.ex_p1()
                with closing(sqlite3.connect(db_path)) as connection:
                    self.assertEqual(connection.execute("PRAGMA journal_mode").fetchone()[0], "wal")
                    self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 1)
                    names = {row[0] for row in connection.execute("SELECT name FROM sqlite_master")}
                    self.assertTrue({"sessions", "preferences", "idx_sessions_created_at",
                                     "idx_sessions_played_date"} <= names)
                self.assert_static()
                print("PASS: empty database migration, EX-H1, EX-P1 and same-origin static files")

                saved_preferences = self.ex_p2()
                first = self.ex_s2(self.ex_s1())
                second = self.ex_s3()
                self.ex_s4(first, second)
                summary = self.ex_s5(first, second)
                print("PASS: EX-P2 and EX-S1 through EX-S5")

                for example in (self.ex_e1, self.ex_e2, self.ex_e3, self.ex_e4,
                                self.ex_e5, self.ex_e6, self.ex_e7):
                    example()
                self.assert_rejection_before_body()
                print("PASS: EX-E1 through EX-E7")

            with running_app(directory, db_path, frontend) as self.address:
                self.ex_h1()
                self.assertEqual(self.api("GET", "/api/preferences", 200)[0], saved_preferences)
                self.ex_s4(first, second)
                restarted = self.ex_s5(first, second)
                if summary["today_date"] == restarted["today_date"]:
                    self.assertEqual(restarted, summary)
                print("PASS: preferences, session snapshots and statistics survived process restart")

                self.ex_s6(saved_preferences)
                self.error("GET", "/api/sessions/1", 404, "SESSION_NOT_FOUND",
                           "Session 1 not found", {})
                print("PASS: EX-S6 clears history and retains preferences")
        print("PASS: server processes stopped and temporary files removed")


if __name__ == "__main__":
    SmokeTest().run_smoke()
