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
from backend.tests.test_api import (
    ContractAssertions,
    LEGACY_PREFERENCES,
    LEGACY_SESSION_ID,
    LEGACY_TIMESTAMP,
    UPDATED_PREFERENCES,
    make_frontend,
    make_legacy_db,
)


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
    def smoke_fresh_database(self, directory, frontend):
        db_path = directory / "data" / "neon_shatter.db"
        self.assertFalse(db_path.parent.exists())

        with running_app(directory, db_path, frontend) as self.address:
            with closing(sqlite3.connect(db_path)) as connection:
                self.assertEqual(connection.execute("PRAGMA journal_mode").fetchone()[0], "wal")
                self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 2)
            saved_preferences, missions = self.run_contract_chain()
            self.assert_static()
            self.assert_rejection_before_body()
            print("PASS A1 · Empty database, V2 contract examples, and same-origin HTTP")

        with running_app(directory, db_path, frontend) as self.address:
            self.ex_h1()
            state = self.state()
            self.assertEqual(state["colony_level"], 5)
            self.assert_balance(state, 561, 971, 410)
            self.assertIs(state["sectors"][1]["unlocked"], True)
            self.assertEqual(self.preferences("GET", UPDATED_PREFERENCES),
                             saved_preferences)
            self.ex_m4(missions)
            print("PASS A2 · Colony, preferences, and mission history survived restart")

            self.ex_r1(saved_preferences)
            print("PASS A3 · Reset recovered the initial colony and retained preferences")

    def smoke_legacy_database(self, directory, frontend):
        db_path = directory / "legacy" / "neon_shatter.db"
        make_legacy_db(db_path)
        with closing(sqlite3.connect(db_path)) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 1)
            session = connection.execute(
                "SELECT * FROM sessions WHERE client_session_id = ?", (LEGACY_SESSION_ID,)
            ).fetchone()
            self.assertIsNotNone(session)

        with running_app(directory, db_path, frontend) as self.address:
            self.ex_h1()
            preferences = self.preferences("GET", LEGACY_PREFERENCES)
            self.assertEqual(preferences["updated_at"], LEGACY_TIMESTAMP)
            self.ex_c2()
            history, _ = self.api("GET", "/api/missions", 200)
            self.assertEqual(history, {"items": [], "total": 0, "limit": 10, "sector_id": None})
            with closing(sqlite3.connect(db_path)) as connection:
                self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 2)
                self.assertEqual(connection.execute(
                    "SELECT * FROM sessions WHERE client_session_id = ?", (LEGACY_SESSION_ID,)
                ).fetchone(), session)
            print("PASS B · V1 database migrated and retained the original preferences and session")

    def test_smoke(self):
        with tempfile.TemporaryDirectory(prefix="neon-shatter-v2-") as temp:
            directory = Path(temp)
            frontend = directory / "frontend"
            make_frontend(frontend)
            self.smoke_fresh_database(directory, frontend)
            self.smoke_legacy_database(directory, frontend)
        print("PASS · Server processes stopped and temporary files removed")


if __name__ == "__main__":
    unittest.main()
