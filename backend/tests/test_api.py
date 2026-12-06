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
from datetime import date, datetime, timezone
from pathlib import Path
from unittest.mock import patch

from backend import catalog, db
from backend.config import Config
from backend.repository import MAX_SQLITE_INTEGER, Repository
from backend.server import RequestHandler, Server
from backend.validation import (
    APIError, MAX_BODY_BYTES, parse_json, validate_mission, validate_preferences,
)


MISSIONS = (
    {
        "client_run_id": "run_s1_retreat_001", "sector_id": "sector_1",
        "theme": "cyber_cyan_pink", "exit_reason": "retreated",
        "score": 3600, "max_combo": 8, "duration_sec": 18, "shattered_total": 15, "fever_shattered": 0,
        "crystals": {"glass_shard": 12, "prism_block": 3, "titan_core": 0, "nova_core": 0},
        "gestures": {"smash": 5, "slash": 9, "shockwave": 1, "orbital": 0},
    },
    {
        "client_run_id": "run_s1_clear_002", "sector_id": "sector_1",
        "theme": "aurora_violet_blue", "exit_reason": "completed",
        "score": 18400, "max_combo": 24, "duration_sec": 45, "shattered_total": 40, "fever_shattered": 12,
        "crystals": {"glass_shard": 26, "prism_block": 9, "titan_core": 2, "nova_core": 3},
        "gestures": {"smash": 12, "slash": 22, "shockwave": 3, "orbital": 0},
    },
    {
        "client_run_id": "run_s1_replay_003", "sector_id": "sector_1",
        "theme": "lava_amber", "exit_reason": "completed",
        "score": 16200, "max_combo": 28, "duration_sec": 45, "shattered_total": 40, "fever_shattered": 20,
        "crystals": {"glass_shard": 30, "prism_block": 5, "titan_core": 2, "nova_core": 3},
        "gestures": {"smash": 10, "slash": 20, "shockwave": 2, "orbital": 8},
    },
)
UPGRADE_PATH = "/api/colony/facilities/{}/upgrade"
INIT_MODIFIERS = {
    "damage_multiplier": 1.0, "smash_damage": 3, "slash_damage": 1,
    "shockwave_min_damage": 2, "shockwave_max_damage": 5, "energy_multiplier": 1.0,
    "combo_window_sec": 2.2, "fever_threshold": 12, "fever_score_multiplier": 1.25,
    "fever_energy_bonus_rate": 0.0, "orbital_enabled": False, "orbital_interval_sec": 0.0,
    "orbital_damage": 0, "orbital_beams": 0,
}
DEFAULT_PREFERENCES = {
    "theme": "cyber_cyan_pink", "sound_enabled": True, "volume": 0.75, "screen_shake": 0.7,
}
UPDATED_PREFERENCES = {
    "theme": "aurora_violet_blue", "sound_enabled": True, "volume": 0.55, "screen_shake": 0.4,
}
LEGACY_TIMESTAMP = "2024-01-02T03:04:05Z"
LEGACY_PREFERENCES = {
    "theme": "lava_amber", "sound_enabled": False, "volume": 0.35, "screen_shake": 0.4,
}
LEGACY_SESSION_ID = "legacy_saved_session"

# Freeze the V1 layout independently of the current production schema.
LEGACY_SCHEMA = (
    """
    CREATE TABLE IF NOT EXISTS preferences (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        theme TEXT NOT NULL DEFAULT 'cyber_cyan_pink'
            CHECK (theme IN ('cyber_cyan_pink', 'aurora_violet_blue', 'lava_amber')),
        sound_enabled INTEGER NOT NULL DEFAULT 1 CHECK (sound_enabled IN (0, 1)),
        volume REAL NOT NULL DEFAULT 0.75 CHECK (volume >= 0.0 AND volume <= 1.0),
        screen_shake REAL NOT NULL DEFAULT 0.7 CHECK (screen_shake >= 0.0 AND screen_shake <= 1.0),
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_session_id TEXT NOT NULL UNIQUE,
        theme TEXT NOT NULL
            CHECK (theme IN ('cyber_cyan_pink', 'aurora_violet_blue', 'lava_amber')),
        max_wave INTEGER NOT NULL CHECK (max_wave >= 1),
        score INTEGER NOT NULL CHECK (score >= 0),
        max_combo INTEGER NOT NULL CHECK (max_combo >= 0),
        duration_sec INTEGER NOT NULL CHECK (duration_sec >= 0),
        shattered_total INTEGER NOT NULL CHECK (shattered_total >= 0),
        shattered_glass INTEGER NOT NULL DEFAULT 0 CHECK (shattered_glass >= 0),
        shattered_prism INTEGER NOT NULL DEFAULT 0 CHECK (shattered_prism >= 0),
        shattered_titan INTEGER NOT NULL DEFAULT 0 CHECK (shattered_titan >= 0),
        shattered_nova INTEGER NOT NULL DEFAULT 0 CHECK (shattered_nova >= 0),
        gesture_smash INTEGER NOT NULL DEFAULT 0 CHECK (gesture_smash >= 0),
        gesture_slash INTEGER NOT NULL DEFAULT 0 CHECK (gesture_slash >= 0),
        gesture_shockwave INTEGER NOT NULL DEFAULT 0 CHECK (gesture_shockwave >= 0),
        played_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK (shattered_total = shattered_glass + shattered_prism + shattered_titan + shattered_nova)
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_sessions_created_at ON sessions (created_at DESC, id DESC)",
    "CREATE INDEX IF NOT EXISTS idx_sessions_played_date ON sessions (played_date)",
)


def make_legacy_db(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path)) as connection, connection:
        connection.execute("BEGIN")
        for statement in LEGACY_SCHEMA:
            connection.execute(statement)
        connection.execute(
            "INSERT INTO preferences VALUES (1, 'lava_amber', 0, 0.35, 0.4, ?)",
            (LEGACY_TIMESTAMP,),
        )
        connection.execute(
            """
            INSERT INTO sessions (
                client_session_id, theme, max_wave, score, max_combo, duration_sec, shattered_total,
                shattered_glass, gesture_smash, played_date, created_at, updated_at
            ) VALUES (?, 'lava_amber', 3, 700, 4, 20, 6, 6, 4, '2024-01-02', ?, ?)
            """,
            (LEGACY_SESSION_ID, LEGACY_TIMESTAMP, LEGACY_TIMESTAMP),
        )
        connection.execute("PRAGMA user_version = 1")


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

    def ex_h1(self):
        result, _ = self.api("GET", "/api/health", 200)
        self.assertEqual(result, {
            "status": "ok", "database": "ok", "schema_version": 2, "timestamp": result["timestamp"],
        })
        self.utc_time(result["timestamp"])

    def ex_p1(self):
        return self.preferences("GET", DEFAULT_PREFERENCES)

    def ex_p2(self):
        updated = self.preferences("PUT", UPDATED_PREFERENCES, payload=UPDATED_PREFERENCES)
        self.assertEqual(self.preferences("GET", UPDATED_PREFERENCES), updated)
        return updated

    def ex_c1(self):
        result, _ = self.api("GET", "/api/colony/catalog", 200)
        self.assertEqual(set(result), {
            "catalog_version", "themes", "gestures", "resources", "crystals", "facilities", "sectors",
        })
        self.assertEqual(result["catalog_version"], "2.0")
        self.assertEqual(result["themes"], ["cyber_cyan_pink", "aurora_violet_blue", "lava_amber"])
        self.assertEqual(result["gestures"], ["smash", "slash", "shockwave", "orbital"])
        self.assertEqual(result["resources"], [{
            "id": "energy", "name": "晶能", "code": "ENG", "unit": "⚡",
            "description": "从外星霓虹晶块提纯的高能结晶，是前哨站扩建与科技升级的核心能源。",
            "initial_amount": 0, "display_order": 1,
        }])
        self.assertEqual(
            [(c["id"], c["base_hp"], c["base_score"], c["base_energy"]) for c in result["crystals"]],
            [("glass_shard", 1, 100, 4), ("prism_block", 3, 260, 12),
             ("titan_core", 6, 600, 32), ("nova_core", 1, 350, 18)],
        )
        self.assertEqual(result["crystals"][-1]["special"], {
            "type": "nova_chain", "blast_radius": 220, "blast_damage": 3, "chain_delay_ms": 80,
        })
        for facility, (fid, category, initial_level, costs) in zip(result["facilities"], (
            ("weapon_core", "combat", 1, [0, 100, 240, 480, 850]),
            ("energy_refinery", "economy", 0, [0, 80, 200, 400, 700, 1100]),
            ("resonance_spire", "synergy", 0, [0, 90, 210, 420, 720, 1150]),
            ("orbital_harvester", "automation", 0, [0, 140, 300, 540, 880, 1350]),
        )):
            self.assertEqual((facility["id"], facility["category"], facility["initial_level"],
                              facility["max_level"]), (fid, category, initial_level, 5))
            self.assertEqual(facility["unlock_requirements"], {
                "cleared_sectors": ["sector_1"] if fid == "orbital_harvester" else [],
                "facility_levels": {},
            })
            self.assertEqual([level["level"] for level in facility["levels"]], list(range(initial_level, 6)))
            self.assertEqual([level["cost"] for level in facility["levels"]],
                             [{"energy": cost} if cost else {} for cost in costs])
            self.assertTrue(all(level["effects"] and level["summary"] for level in facility["levels"]))
        self.assertEqual(len(result["facilities"]), 4)
        self.assertEqual(len(result["sectors"]), 6)
        for index, (sector, (duration, hp, energy, thresholds, reward, weights)) in enumerate(zip(
            result["sectors"], (
                (45, 1.0, 1.0, [160, 260, 380], 120, [65, 22, 5, 8]),
                (48, 1.25, 1.25, [320, 480, 680], 200, [48, 32, 10, 10]),
                (52, 1.5, 1.5, [520, 760, 1050], 320, [36, 32, 18, 14]),
                (55, 1.9, 1.85, [820, 1180, 1600], 480, [28, 32, 26, 14]),
                (58, 2.4, 2.2, [1200, 1700, 2300], 700, [24, 30, 28, 18]),
                (60, 3.0, 2.6, [1750, 2450, 3300], 1000, [20, 28, 32, 20]),
            )
        ), 1):
            self.assertEqual((sector["id"], sector["order"]), (f"sector_{index}", index))
            self.assertEqual(sector["next_sector_id"], f"sector_{index + 1}" if index < 6 else None)
            self.assertEqual((sector["duration_sec"], sector["hp_multiplier"], sector["energy_multiplier"]),
                             (duration, hp, energy))
            self.assertAlmostEqual(sum(sector["phases"].values()), duration)
            self.assertEqual(sector["target_energy"], thresholds[0])
            self.assertEqual(sector["star_thresholds"], thresholds)
            self.assertEqual(sector["first_clear_rewards"], {"energy": reward})
            self.assertEqual(sector["spawn_weights"], dict(zip(MISSIONS[0]["crystals"], weights)))

    def assert_balance(self, state, amount, earned, spent):
        energy = state["resources"]["energy"]
        self.utc_time(energy["updated_at"])
        self.assertEqual(energy, {
            "resource_id": "energy", "amount": amount, "total_earned": earned,
            "total_spent": spent, "updated_at": energy["updated_at"],
        })

    def assert_initial_state(self, state):
        self.assertEqual(set(state), {
            "colony_level", "max_colony_level", "resources", "facilities", "computed_modifiers",
            "sectors", "modules", "stats",
        })
        self.assertEqual((state["colony_level"], state["max_colony_level"]), (1, 20))
        self.assertEqual(set(state["resources"]), {"energy"})
        self.assert_balance(state, 0, 0, 0)
        self.assertEqual(state["computed_modifiers"], INIT_MODIFIERS)
        self.assertIs(state["computed_modifiers"]["orbital_enabled"], False)
        self.assertEqual(state["modules"], {})
        self.assertEqual(len(state["facilities"]), 4)
        for row, (fid, level, cost, prerequisites) in zip(state["facilities"], (
            ("weapon_core", 1, 100, True), ("energy_refinery", 0, 80, True),
            ("resonance_spire", 0, 90, True), ("orbital_harvester", 0, 140, False),
        )):
            self.utc_time(row["updated_at"])
            self.assertEqual(row, {
                "facility_id": fid, "level": level, "max_level": 5, "can_upgrade": False,
                "upgrade_block_reason": "INSUFFICIENT_RESOURCES" if prerequisites else "PREREQUISITE_NOT_MET",
                "next_level_cost": {"energy": cost}, "prerequisites_met": prerequisites,
                "state": {}, "updated_at": row["updated_at"],
            })
            self.assertIs(row["can_upgrade"], False)
            self.assertIs(row["prerequisites_met"], prerequisites)
        self.assertEqual(len(state["sectors"]), 6)
        for idx, row in enumerate(state["sectors"], 1):
            self.utc_time(row["updated_at"])
            self.assertEqual(row, {
                "sector_id": f"sector_{idx}", "unlocked": idx == 1, "cleared": False,
                "first_clear_claimed": False, "best_energy": 0, "best_score": 0, "best_stars": 0,
                "clear_count": 0, "attempt_count": 0, "updated_at": row["updated_at"],
            })
            self.assertIs(row["unlocked"], idx == 1)
        today = state["stats"]["today_date"]
        self.assertEqual(date.fromisoformat(today).isoformat(), today)
        self.assertEqual(state["stats"], {
            "total_missions": 0, "total_clears": 0, "sectors_cleared": 0, "total_sectors": 6,
            "total_stars": 0, "max_stars": 18, "total_shattered": 0, "today_shattered": 0,
            "best_score": 0, "best_combo": 0, "today_date": today,
        })

    def state(self):
        return self.api("GET", "/api/colony/state", 200)[0]

    def ex_c2(self):
        self.assert_initial_state(self.state())

    def assert_mission(self, result, index, base_energy, fever_bonus, stars, first_reward):
        self.assertEqual(set(result), {"mission", "settlement", "colony_state"})
        mission = result["mission"]
        created = self.utc_time(mission["created_at"])
        self.assertEqual(mission, {
            **MISSIONS[index - 1], "id": index, "created_at": mission["created_at"],
            "played_date": created.astimezone().date().isoformat(),
            "stars": stars, "cleared": stars > 0, "first_clear_awarded": first_reward > 0,
            "base_energy_earned": base_energy, "fever_energy_bonus": fever_bonus,
            "mission_energy": base_energy + fever_bonus,
            "first_clear_rewards": {"energy": first_reward} if first_reward else {},
            "total_rewards": {"energy": base_energy + fever_bonus + first_reward},
        })
        self.assertIs(mission["cleared"], stars > 0)
        self.assertIs(mission["first_clear_awarded"], first_reward > 0)
        return mission

    def ex_m1(self):
        result, _ = self.api("POST", "/api/missions", 201, payload=MISSIONS[0])
        mission = self.assert_mission(result, 1, 84, 0, 0, 0)
        self.assertEqual(result["settlement"], {
            "target_energy": 160, "newly_cleared": False, "unlocked_sector_ids": [],
            "new_best_energy": True, "new_best_stars": False,
        })
        state = result["colony_state"]
        self.assert_balance(state, 84, 84, 0)
        self.assertIs(state["facilities"][1]["can_upgrade"], True)
        self.assertIs(state["sectors"][1]["unlocked"], False)
        return mission

    def assert_upgrade(self, facility_id, level, cost, balance, colony_level, modifiers, **request):
        result, _ = self.api("POST", UPGRADE_PATH.format(facility_id), 200, **request)
        state = result["colony_state"]
        self.assertEqual(result, {
            "facility_id": facility_id, "previous_level": level, "new_level": level + 1,
            "spent": {"energy": cost}, "colony_state": state,
        })
        self.assert_balance(state, *balance)
        self.assertEqual(state["colony_level"], colony_level)
        for key, value in modifiers.items():
            self.assertEqual(state["computed_modifiers"][key], value)

    def ex_f1(self):
        self.assert_upgrade("energy_refinery", 0, 80, (4, 84, 80), 2, {"energy_multiplier": 1.2})

    def ex_m2(self):
        result, _ = self.api("POST", "/api/missions", 201, payload=MISSIONS[1])
        mission = self.assert_mission(result, 2, 396, 0, 3, 120)
        self.assertEqual(result["settlement"], {
            "target_energy": 160, "newly_cleared": True, "unlocked_sector_ids": ["sector_2"],
            "new_best_energy": True, "new_best_stars": True,
        })
        state = result["colony_state"]
        self.assert_balance(state, 520, 600, 80)
        self.assertIs(state["sectors"][1]["unlocked"], True)
        self.assertIs(state["facilities"][3]["prerequisites_met"], True)
        self.assertIs(state["facilities"][3]["can_upgrade"], True)
        return mission

    def ex_f2_f3_f4(self):
        self.assert_upgrade("orbital_harvester", 0, 140, (380, 600, 220), 3, {
            "orbital_enabled": True, "orbital_interval_sec": 4.5, "orbital_damage": 2, "orbital_beams": 1,
        }, payload={})
        self.assert_upgrade("weapon_core", 1, 100, (280, 600, 320), 4, {
            "damage_multiplier": 1.4, "smash_damage": 4, "slash_damage": 2,
        }, body=b"0\r\n\r\n", headers={"Transfer-Encoding": "chunked"})
        self.assert_upgrade("resonance_spire", 0, 90, (190, 600, 410), 5, {
            "combo_window_sec": 2.5, "fever_score_multiplier": 1.4, "fever_energy_bonus_rate": 0.08,
        }, headers={"Content-Length": "0"})

    def ex_m3(self):
        result, _ = self.api("POST", "/api/missions", 201, payload=MISSIONS[2])
        mission = self.assert_mission(result, 3, 357, 14, 2, 0)
        self.assertEqual(result["settlement"], {
            "target_energy": 160, "newly_cleared": False, "unlocked_sector_ids": [],
            "new_best_energy": False, "new_best_stars": False,
        })
        state = result["colony_state"]
        self.assert_balance(state, 561, 971, 410)
        progress = state["sectors"][0]
        self.assertEqual((progress["best_energy"], progress["best_stars"], progress["clear_count"],
                          progress["attempt_count"]), (396, 3, 2, 3))
        self.assertIs(progress["first_clear_claimed"], True)
        self.assertIs(progress["cleared"], True)
        stats = state["stats"]
        self.assertEqual(
            [stats[name] for name in ("total_missions", "total_clears", "sectors_cleared", "total_stars",
                                      "total_shattered", "best_score", "best_combo")],
            [3, 2, 1, 3, 95, 18400, 28],
        )
        return mission

    def ex_m4(self, missions):
        for suffix, limit, sector, rows, total in (
            ("?limit=10&sector_id=sector_1", 10, "sector_1", missions, 3),
            ("?limit=1&sector_id=sector_1", 1, "sector_1", missions[:1], 3),
            ("?sector_id=sector_2", 10, "sector_2", [], 0),
            ("", 10, None, missions, 3),
        ):
            result, _ = self.api("GET", "/api/missions" + suffix, 200)
            self.assertEqual(result, {"items": rows, "total": total, "limit": limit, "sector_id": sector})

    def ex_r1(self, saved_preferences):
        result, _ = self.api("POST", "/api/colony/reset", 200, payload={})
        self.assertEqual(result, {"reset": True, "deleted_missions": 3, "colony_state": result["colony_state"]})
        self.assert_initial_state(result["colony_state"])
        self.ex_c2()
        history, _ = self.api("GET", "/api/missions", 200)
        self.assertEqual(history, {"items": [], "total": 0, "limit": 10, "sector_id": None})
        self.assertEqual(self.preferences("GET", UPDATED_PREFERENCES), saved_preferences)

    def ex_e1(self):
        for body in (b"{bad json", b'{"score":NaN}', b'{"score":Infinity}', b'{"score":-Infinity}',
                     b"", b" ", b"[]", b'{"score":0,"score":1}', b'{"crystals":{"x":0,"x":1}}'):
            with self.subTest(body=body):
                self.error("POST", "/api/missions", 400, "INVALID_JSON", body=body)

    def ex_e2(self):
        self.error(
            "PUT", "/api/preferences", 400, "VALIDATION_ERROR", details={
                "theme": "must be one of: cyber_cyan_pink, aurora_violet_blue, lava_amber",
                "sound_enabled": "must be a boolean", "volume": "must be a number between 0.0 and 1.0",
            }, payload={"theme": "neon_invalid", "sound_enabled": 1, "volume": 1.5},
        )
        for payload, details in (
            ({}, {"body": "must contain at least one writable field"}),
            ({"foo": "bar"}, {"foo": "unknown field"}),
            ({"updated_at": "2026-01-01T00:00:00Z"}, {"updated_at": "read-only field"}),
        ):
            self.error("PUT", "/api/preferences", 400, "VALIDATION_ERROR", details=details, payload=payload)

    def ex_e3(self):
        payload = dict(
            MISSIONS[0], client_run_id="run_bad_payload_001", exit_reason="completed", score=1000,
            max_combo=5, duration_sec=30, shattered_total=10, fever_shattered=12,
            crystals={"glass_shard": 5, "prism_block": 2, "titan_core": 1, "nova_core": 0},
            gestures={"smash": 3, "slash": 4, "shockwave": 1, "orbital": 0},
        )
        self.error("POST", "/api/missions", 400, "VALIDATION_ERROR", "Validation failed", {
            "shattered_total": "must equal the sum of crystals (8)",
            "fever_shattered": "must be less than or equal to shattered_total",
        }, payload=payload)
        for key in ("mission_energy", "cleared", "stars", "id", "created_at"):
            self.error("POST", "/api/missions", 400, "VALIDATION_ERROR",
                       details={key: "read-only field"}, payload=dict(MISSIONS[0], **{key: 1}))

    def ex_e4(self):
        before = self.state()
        self.error(
            "POST", "/api/missions", 409, "DUPLICATE_RUN",
            "Mission with this client_run_id already exists",
            {"client_run_id": MISSIONS[0]["client_run_id"]}, payload=MISSIONS[0],
        )
        after = self.state()
        self.assertEqual(after["resources"], before["resources"])
        self.assertEqual(after["sectors"], before["sectors"])
        self.assertEqual(after["stats"]["total_missions"], before["stats"]["total_missions"])

    def ex_e5(self):
        self.error("POST", "/api/missions", 403, "SECTOR_LOCKED",
                   "Sector sector_2 is locked", {"sector_id": "sector_2"},
                   payload=dict(MISSIONS[0], sector_id="sector_2"))

    def ex_e6(self):
        self.error("POST", "/api/missions", 404, "SECTOR_NOT_FOUND",
                   payload=dict(MISSIONS[0], sector_id="sector_99"))
        self.error("POST", UPGRADE_PATH.format("warp_drive"), 404, "FACILITY_NOT_FOUND")
        for path in ("/api", "/api/unknown", "/api/health/", UPGRADE_PATH.format("bad/extra"),
                     UPGRADE_PATH.format("weapon%5Fcore"), UPGRADE_PATH.format("A"),
                     UPGRADE_PATH.format("x" * 65)):
            self.error("POST", path, 404, "NOT_FOUND")

    def ex_e7(self):
        self.error(
            "POST", UPGRADE_PATH.format("orbital_harvester"), 409, "PREREQUISITE_NOT_MET",
            "Upgrade prerequisites are not met for orbital_harvester",
            {"facility_id": "orbital_harvester", "missing_cleared_sectors": ["sector_1"],
             "missing_facility_levels": {}},
        )

    def ex_e8(self):
        self.error("POST", UPGRADE_PATH.format("weapon_core"), 409, "INSUFFICIENT_RESOURCES",
                   "Insufficient resources to upgrade weapon_core",
                   {"energy": {"required": 100, "available": 4, "shortfall": 96}})

    def ex_e10(self):
        for method, path, allow in (
            ("DELETE", "/api/colony/state", "GET"), ("GET", "/api/colony/reset", "POST"),
            ("PUT", "/api/missions", "GET, POST"), ("POST", "/api/preferences", "GET, PUT"),
            ("OPTIONS", "/api/health", "GET"), ("POST", "/api/colony/catalog", "GET"),
            ("GET", UPGRADE_PATH.format("weapon_core"), "POST"),
        ):
            headers = self.error(method, path, 405, "METHOD_NOT_ALLOWED")
            self.assertEqual(headers["Allow"], allow)
        for query in ("limit=0", "limit=51", "limit=abc", "sector_id=sector_99", "foo=1", "limit=01",
                      "limit=", "limit", "limit=1&limit=2", "limit=+1", "limit=%EF%BC%91",
                      "sector_id=", "sector_id=sector_1&sector_id=sector_2", "limit=1;foo=1",
                      "limit=" + "9" * 310):
            self.error("GET", "/api/missions?" + query, 400, "INVALID_QUERY")
        for method, path, payload in (
            ("GET", "/api/health", None), ("GET", "/api/preferences", None),
            ("GET", "/api/colony/state", None), ("GET", "/api/colony/catalog", None),
            ("PUT", "/api/preferences", {"volume": 1}), ("POST", "/api/missions", MISSIONS[0]),
            ("POST", "/api/colony/reset", None), ("POST", UPGRADE_PATH.format("weapon_core"), {}),
        ):
            self.error(method, path + "?foo=1", 400, "INVALID_QUERY", payload=payload)
        listing, _ = self.api("GET", "/api/missions?limit=50", 200)
        self.assertEqual(listing["limit"], 50)

    def ex_e11(self):
        exact = b"{}".ljust(MAX_BODY_BYTES)
        # A valid body at the byte limit reaches field validation.
        self.error("PUT", "/api/preferences", 400, "VALIDATION_ERROR", body=exact)
        self.error("PUT", "/api/preferences", 413, "PAYLOAD_TOO_LARGE", body=exact + b" ")
        self.error("POST", "/api/unknown", 404, "NOT_FOUND", body=exact + b" ")
        self.error("POST", "/api/health", 405, "METHOD_NOT_ALLOWED", body=exact + b" ")
        for path in ("/api/colony/reset", UPGRADE_PATH.format("weapon_core")):
            self.error("POST", path, 400, "VALIDATION_ERROR", details={"force": "unknown field"},
                       payload={"force": True})
            self.error("POST", path, 400, "INVALID_JSON", body=b" ")
            self.error("POST", path, 413, "PAYLOAD_TOO_LARGE", body=exact + b" ")

    def run_contract_chain(self):
        self.ex_h1()
        self.ex_p1()
        saved_preferences = self.ex_p2()
        self.ex_c1()
        self.ex_c2()
        self.ex_e5()
        self.ex_e7()
        first = self.ex_m1()
        self.ex_f1()
        self.ex_e8()
        second = self.ex_m2()
        self.ex_f2_f3_f4()
        third = self.ex_m3()
        missions = [third, second, first]
        self.ex_m4(missions)
        for example in (self.ex_e1, self.ex_e2, self.ex_e3, self.ex_e4, self.ex_e6,
                        self.ex_e10, self.ex_e11):
            with self.subTest(example=example.__name__):
                example()
        return saved_preferences, missions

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

    def test_v2_contract_evolution_and_reset(self):
        saved_preferences, _ = self.run_contract_chain()
        self.ex_r1(saved_preferences)
        result, _ = self.api("POST", "/api/missions", 201, payload=MISSIONS[0])
        self.assertFalse(result["mission"]["cleared"])

    def test_ex_e9_max_level_wins_over_prerequisites_and_balance(self):
        with closing(db.get_connection(self.db_path)) as connection:
            connection.execute(
                "UPDATE colony_facilities SET level = 5 WHERE facility_id IN (?, ?)",
                ("energy_refinery", "orbital_harvester"),
            )
        for facility_id in ("energy_refinery", "orbital_harvester"):
            self.error(
                "POST", UPGRADE_PATH.format(facility_id), 409, "MAX_LEVEL_REACHED",
                f"Facility {facility_id} has already reached max level",
                {"facility_id": facility_id, "level": 5, "max_level": 5},
            )
        status = self.state()["facilities"][3]
        self.assertEqual(status["upgrade_block_reason"], "MAX_LEVEL_REACHED")
        self.assertIsNone(status["next_level_cost"])
        self.assertIs(status["prerequisites_met"], False)

    def test_conflict_precedence_and_no_side_effects(self):
        self.ex_m1()
        before = self.state()
        self.error("POST", "/api/missions", 409, "DUPLICATE_RUN", payload=dict(MISSIONS[0], sector_id="sector_2"))
        self.error("POST", "/api/missions", 404, "SECTOR_NOT_FOUND", payload=dict(MISSIONS[0], sector_id="sector_99"))
        self.error("POST", "/api/missions", 400, "VALIDATION_ERROR", payload=dict(MISSIONS[0], sector_id="sector_99", score=-1))
        self.error("POST", "/api/missions", 400, "VALIDATION_ERROR", payload=dict(MISSIONS[0], sector_id="Sector_2"))
        path = UPGRADE_PATH.format("warp_drive")
        self.error("POST", path, 400, "INVALID_JSON", body=b"x")
        self.error("POST", path, 400, "VALIDATION_ERROR", payload={"force": True})
        self.assertEqual(self.state()["resources"], before["resources"])
        self.assertEqual(self.state()["sectors"], before["sectors"])

    def test_static_mime_methods_and_path_containment(self):
        self.assert_static()

    def test_rejection_responds_before_draining_request_body(self):
        for attempt in range(3):
            with self.subTest(attempt=attempt):
                self.assert_rejection_before_body()

    def test_chunked_and_content_length_boundaries(self):
        exact = b'{"volume":0.5}'.ljust(MAX_BODY_BYTES)
        self.api("PUT", "/api/preferences", 200, body=exact)
        self.api("PUT", "/api/preferences", 200, body=iter((exact[:8], exact[8:])), encode_chunked=True)
        self.error("PUT", "/api/preferences", 413, "PAYLOAD_TOO_LARGE",
                   body=b"10000\r\n" + exact + b"\r\n1\r\n",
                   headers={"Transfer-Encoding": "chunked"})
        self.error("PUT", "/api/preferences", 413, "PAYLOAD_TOO_LARGE", body=b"",
                   headers={"Content-Length": "9" * 5000})
        for body, headers in (
            (b"1\r\nx\r\nZ\r\n", {"Transfer-Encoding": "chunked"}),
            (b"0\r\n\r\n", {"Transfer-Encoding": "chunked", "Content-Length": "5"}),
            (b"", {"Content-Length": "-1"}),
            (b"", {"Transfer-Encoding": "gzip"}),
        ):
            self.error("PUT", "/api/preferences", 400, "INVALID_JSON", body=body, headers=headers)

    def test_data_and_action_body_rules(self):
        for method, path in (("PUT", "/api/preferences"), ("POST", "/api/missions")):
            for body, headers in (
                (None, {}), (b"", {"Content-Length": "0"}),
                (b"0\r\n\r\n", {"Transfer-Encoding": "chunked"}),
                (b" ", {}), (b"[]", {}),
            ):
                self.error(method, path, 400, "INVALID_JSON", body=body, headers=headers)
            self.error(method, path, 400, "VALIDATION_ERROR", payload={})
        for request in ({}, {"payload": {}}, {"headers": {"Content-Length": "0"}},
                        {"body": b"0\r\n\r\n", "headers": {"Transfer-Encoding": "chunked"}}):
            result, _ = self.api("POST", "/api/colony/reset", 200, **request)
            self.assert_initial_state(result["colony_state"])

    def test_concurrent_upgrades_only_spend_once(self):
        with closing(db.get_connection(self.db_path)) as connection:
            connection.execute("UPDATE colony_resources SET amount = 100, total_earned = 100")
        participants = 6
        barrier = threading.Barrier(participants, timeout=5)

        def upgrade(_):
            barrier.wait()
            status, _, raw = self.request("POST", UPGRADE_PATH.format("weapon_core"))
            return status, json.loads(raw)

        with ThreadPoolExecutor(max_workers=participants) as pool:
            outcomes = list(pool.map(upgrade, range(participants)))
        self.assertEqual(sorted(status for status, _ in outcomes), [200] + [409] * (participants - 1))
        for status, payload in outcomes:
            if status == 409:
                self.assertEqual(payload["error"]["code"], "INSUFFICIENT_RESOURCES")
        state = self.state()
        self.assert_balance(state, 0, 100, 100)
        self.assertEqual(state["facilities"][0]["level"], 2)

    def test_concurrent_duplicate_and_first_clear_are_atomic(self):
        participants = 4
        barrier = threading.Barrier(participants, timeout=5)

        def settle(index):
            barrier.wait()
            mission = MISSIONS[1] if index % 2 == 0 else dict(MISSIONS[1], client_run_id="other_clear")
            status, _, raw = self.request("POST", "/api/missions", payload=mission)
            return status, json.loads(raw)

        with ThreadPoolExecutor(max_workers=participants) as pool:
            outcomes = list(pool.map(settle, range(participants)))
        self.assertEqual(sorted(status for status, _ in outcomes), [201, 201, 409, 409])
        self.assertEqual(sum(payload["mission"]["first_clear_awarded"]
                             for status, payload in outcomes if status == 201), 1)
        for status, payload in outcomes:
            if status == 409:
                self.assertEqual(payload["error"]["code"], "DUPLICATE_RUN")
        state = self.state()
        self.assert_balance(state, 780, 780, 0)
        self.assertEqual(state["sectors"][0]["attempt_count"], 2)
        self.assertEqual(state["sectors"][0]["clear_count"], 2)

    def test_v2_error_envelope_for_database_failures(self):
        with patch("backend.repository.get_connection", side_effect=sqlite3.OperationalError("database is locked")):
            self.error("GET", "/api/health", 503, "DATABASE_BUSY")
        with patch("backend.repository.get_connection", side_effect=sqlite3.OperationalError("private")):
            with self.assertLogs(level="ERROR"):
                self.error("GET", "/api/health", 500, "INTERNAL_ERROR", "Internal server error", {})


class TestCatalog(unittest.TestCase):
    def test_crystal_hp_rounds_positive_halves_up_and_clamps_to_one(self):
        for base_hp, multiplier, expected in ((3, 1.5, 5), (1, 0.1, 1), (6, 1.9, 11), (6, 1.25, 8)):
            with self.subTest(base_hp=base_hp, multiplier=multiplier):
                self.assertEqual(catalog.compute_crystal_hp(base_hp, multiplier), expected)

    def test_modifiers_are_aggregated_from_each_selected_level(self):
        modifiers = catalog.compute_modifiers({
            "weapon_core": 5, "energy_refinery": 4, "resonance_spire": 3, "orbital_harvester": 2,
        })
        self.assertEqual(modifiers, {
            "damage_multiplier": 3.0, "smash_damage": 10, "slash_damage": 3,
            "shockwave_min_damage": 7, "shockwave_max_damage": 16, "energy_multiplier": 1.8,
            "combo_window_sec": 3.1, "fever_threshold": 11, "fever_score_multiplier": 1.7,
            "fever_energy_bonus_rate": 0.24, "orbital_enabled": True, "orbital_interval_sec": 3.6,
            "orbital_damage": 3, "orbital_beams": 1,
        })
        self.assertEqual(catalog.compute_modifiers({}), INIT_MODIFIERS)

    def test_integer_settlement_and_star_thresholds(self):
        modifiers = catalog.compute_modifiers({"energy_refinery": 1, "resonance_spire": 1})
        run = MISSIONS[2]
        self.assertEqual(catalog.compute_mission_settlement(
            "sector_1", run["crystals"], run["shattered_total"], run["fever_shattered"], modifiers,
        ), {"base_energy_earned": 357, "fever_energy_bonus": 14, "mission_energy": 371,
            "cleared": True, "stars": 2})
        for shards, stars in ((0, 0), (39, 0), (40, 1), (64, 1), (65, 2), (94, 2), (95, 3)):
            with self.subTest(shards=shards):
                crystals = dict.fromkeys(run["crystals"], 0)
                crystals["glass_shard"] = shards
                result = catalog.compute_mission_settlement(
                    "sector_1", crystals, shards, 0, INIT_MODIFIERS,
                )
                self.assertIs(type(result["mission_energy"]), int)
                self.assertEqual(result["mission_energy"], 4 * shards)
                self.assertEqual(result["stars"], stars)
                self.assertIs(result["cleared"], stars > 0)

    def test_upgrade_checks_facility_levels_then_every_resource(self):
        facility = catalog.FACILITIES["orbital_harvester"]
        requirements = {"cleared_sectors": ["sector_1"], "facility_levels": {"weapon_core": 2}}
        levels = {"orbital_harvester": 0, "weapon_core": 1}
        with patch.dict(facility, unlock_requirements=requirements):
            result = catalog.evaluate_facility_upgrade("orbital_harvester", levels, set(), {})
            self.assertEqual(result["upgrade_block_reason"], "PREREQUISITE_NOT_MET")
            self.assertEqual(result["details"], {
                "facility_id": "orbital_harvester", "missing_cleared_sectors": ["sector_1"],
                "missing_facility_levels": {"weapon_core": 2},
            })
        with patch.dict(facility["levels"][1]["cost"], biomass=10):
            result = catalog.evaluate_facility_upgrade("orbital_harvester", levels, {"sector_1"}, {"energy": 140})
        self.assertEqual(result["upgrade_block_reason"], "INSUFFICIENT_RESOURCES")
        self.assertEqual(result["details"], {"biomass": {"required": 10, "available": 0, "shortfall": 10}})


class TestDatabase(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.path = Path(temporary.name) / "nested" / "test.db"
        self.repository = Repository(self.path)

    def test_fresh_migration_pragmas_schema_and_idempotent_seed(self):
        db.init_db(self.path)
        with closing(db.get_connection(self.path)) as connection:
            for pragma, expected in (("journal_mode", "wal"), ("foreign_keys", 1),
                                     ("busy_timeout", 5000), ("user_version", 2)):
                self.assertEqual(connection.execute(f"PRAGMA {pragma}").fetchone()[0], expected)
            tables = {row[0] for row in connection.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
            )}
            self.assertEqual(tables, {
                "preferences", "colony_resources", "colony_facilities", "colony_modules",
                "sector_progress", "mission_runs",
            })
            indexes = {row["name"] for row in connection.execute("PRAGMA index_list(mission_runs)")}
            self.assertTrue({
                "idx_mission_runs_created_at", "idx_mission_runs_sector_created", "idx_mission_runs_played_date",
            } <= indexes)
            connection.execute("UPDATE preferences SET volume = 0.3")
            connection.execute("UPDATE colony_resources SET amount = 25")
            connection.execute("DELETE FROM colony_facilities WHERE facility_id = 'resonance_spire'")
            connection.execute("DELETE FROM sector_progress WHERE sector_id = 'sector_6'")
        db.init_db(self.path)
        state = self.repository.get_colony_state()
        self.assertEqual(self.repository.get_preferences()["volume"], 0.3)
        self.assertEqual(state["resources"]["energy"]["amount"], 25)
        self.assertEqual(state["facilities"][2]["level"], 0)
        self.assertIs(state["sectors"][-1]["unlocked"], False)
        with closing(db.get_connection(self.path)) as connection:
            connection.execute("DELETE FROM preferences")
        db.init_db(self.path)
        self.assertEqual(self.repository.get_preferences()["volume"], 0.75)

    def test_preserves_v1_preferences_sessions_and_indexes_exactly(self):
        make_legacy_db(self.path)
        with closing(db.get_connection(self.path)) as connection:
            before = self.legacy_snapshot(connection)
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 1)
        db.init_db(self.path)
        with closing(db.get_connection(self.path)) as connection:
            self.assertEqual(self.legacy_snapshot(connection), before)
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 2)
        self.assertEqual(self.repository.get_preferences(), dict(LEGACY_PREFERENCES, updated_at=LEGACY_TIMESTAMP))
        self.assertEqual(self.repository.get_colony_state()["colony_level"], 1)
        self.assertEqual(self.repository.list_missions()["total"], 0)
        self.repository.reset_colony()
        with closing(db.get_connection(self.path)) as connection:
            self.assertEqual(self.legacy_snapshot(connection), before)

    @staticmethod
    def legacy_snapshot(connection):
        return (
            [tuple(row) for row in connection.execute("SELECT * FROM preferences")],
            [tuple(row) for row in connection.execute("SELECT * FROM sessions")],
            [tuple(row) for row in connection.execute("PRAGMA index_list(sessions)")],
        )

    def test_refuses_newer_schema_without_seeding(self):
        self.path.parent.mkdir()
        with closing(db.get_connection(self.path)) as connection:
            connection.execute("PRAGMA user_version = 3")
            connection.execute("CREATE TABLE future_state (value TEXT)")
            connection.execute("INSERT INTO future_state VALUES ('preserve me')")
        with self.assertRaisesRegex(RuntimeError, r"schema version 3"):
            db.init_db(self.path)
        with closing(db.get_connection(self.path)) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 3)
            self.assertEqual(connection.execute("SELECT value FROM future_state").fetchone()[0], "preserve me")
            self.assertEqual(connection.execute("SELECT name FROM sqlite_master").fetchone()[0], "future_state")

    def test_failed_migration_rolls_back_ddl_seed_and_version_for_v0_and_v1(self):
        real_seed = db.seed_colony

        def fail_after_seed(connection, timestamp):
            real_seed(connection, timestamp)
            connection.execute("INSERT INTO nonexistent_table VALUES (1)")

        for version in (0, 1):
            with self.subTest(version=version):
                path = self.path.with_name(f"v{version}.db")
                path.parent.mkdir(exist_ok=True)
                if version == 1:
                    make_legacy_db(path)
                with closing(db.get_connection(path)) as connection:
                    before = [tuple(row) for row in connection.execute("SELECT * FROM sqlite_master")]
                    legacy = self.legacy_snapshot(connection) if version == 1 else None
                with patch.object(db, "seed_colony", side_effect=fail_after_seed):
                    with self.assertRaises(sqlite3.OperationalError):
                        db.init_db(path)
                with closing(db.get_connection(path)) as connection:
                    self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], version)
                    self.assertEqual([tuple(row) for row in connection.execute("SELECT * FROM sqlite_master")], before)
                    if version == 1:
                        self.assertEqual(self.legacy_snapshot(connection), legacy)
                db.init_db(path)

    def test_text_primary_keys_and_integer_ledger_constraints(self):
        db.init_db(self.path)
        with closing(db.get_connection(self.path)) as connection:
            for table, field in (
                ("colony_resources", "resource_id"), ("colony_facilities", "facility_id"),
                ("colony_modules", "module_id"), ("sector_progress", "sector_id"),
            ):
                with self.subTest(table=table), self.assertRaises(sqlite3.IntegrityError):
                    connection.execute(f"INSERT INTO {table} ({field}, updated_at) VALUES (NULL, 'utc')")
            for field in ("amount", "total_earned", "total_spent"):
                for value in (0.25, -1):
                    with self.subTest(field=field, value=value), self.assertRaises(sqlite3.IntegrityError):
                        connection.execute(f"UPDATE colony_resources SET {field} = ?", (value,))

    def test_row_based_resources_and_module_objects(self):
        db.init_db(self.path)
        with closing(db.get_connection(self.path)) as connection:
            connection.execute("INSERT INTO colony_resources (resource_id, amount, updated_at) VALUES ('biomass', 15, ?)",
                               (LEGACY_TIMESTAMP,))
            connection.execute("UPDATE colony_resources SET amount = 100 WHERE resource_id = 'energy'")
            connection.execute("UPDATE colony_facilities SET state_json = ? WHERE facility_id = 'weapon_core'",
                               ('{"calibrated":true}',))
        repo = self.repository
        self.assertIsNone(repo.get_module_state("farm"))
        first = repo.upsert_module_state("farm", {"plots": []})
        self.assertEqual(first["schema_version"], 1)
        saved = repo.upsert_module_state("farm", {"plots": [{"crop": "grass"}]}, schema_version=2)
        self.assertEqual(repo.get_module_state("farm"), saved)
        self.assertEqual(saved["schema_version"], 2)
        with self.assertRaises(ValueError):
            repo.upsert_module_state("farm", ["invalid"])
        facility = catalog.FACILITIES["weapon_core"]
        with patch.dict(facility["levels"][1]["cost"], biomass=10):
            result = repo.upgrade_facility("weapon_core")
        self.assertEqual(result["spent"], {"energy": 100, "biomass": 10})
        state = result["colony_state"]
        self.assertEqual(state["modules"], {"farm": saved})
        self.assertEqual(state["facilities"][0]["state"], {"calibrated": True})
        self.assertEqual(state["resources"]["biomass"]["amount"], 5)
        self.assertEqual(state["resources"]["biomass"]["total_spent"], 10)
        self.assertEqual(repo.reset_colony()["colony_state"]["modules"], {})
        self.assertIsNone(repo.get_module_state("farm"))

    def test_rejects_non_object_extension_data_on_read(self):
        db.init_db(self.path)
        with closing(db.get_connection(self.path)) as connection:
            connection.execute("INSERT INTO colony_modules (module_id, state_json, updated_at) VALUES ('farm', '[]', 'utc')")
        with self.assertRaises(ValueError):
            self.repository.get_module_state("farm")
        self.repository.reset_colony()
        self.repository.create_mission(MISSIONS[0])
        with closing(db.get_connection(self.path)) as connection:
            connection.execute("UPDATE mission_runs SET metadata_json = 'null'")
        with self.assertRaises(ValueError):
            self.repository.list_missions()

    def test_integer_overflow_rolls_back_ledger_progress_and_mission(self):
        db.init_db(self.path)
        repo = self.repository
        for field in ("amount", "total_earned", "attempt_count"):
            with self.subTest(field=field):
                repo.reset_colony()
                table = "sector_progress" if field == "attempt_count" else "colony_resources"
                with closing(db.get_connection(self.path)) as connection:
                    connection.execute(f"UPDATE {table} SET {field} = ?", (MAX_SQLITE_INTEGER,))
                before = repo.get_colony_state()
                with self.assertRaises(OverflowError):
                    repo.create_mission(MISSIONS[1])
                after = repo.get_colony_state()
                self.assertEqual(after["resources"], before["resources"])
                self.assertEqual(after["sectors"], before["sectors"])
                self.assertEqual(repo.list_missions()["total"], 0)

    def test_spending_overflow_rolls_back_a_previous_resource_deduction(self):
        db.init_db(self.path)
        with closing(db.get_connection(self.path)) as connection:
            connection.execute("UPDATE colony_resources SET amount = 100")
            connection.execute(
                "INSERT INTO colony_resources (resource_id, amount, total_spent, updated_at) VALUES (?, ?, ?, ?)",
                ("biomass", 10, MAX_SQLITE_INTEGER, LEGACY_TIMESTAMP),
            )
        before = self.repository.get_colony_state()
        facility = catalog.FACILITIES["weapon_core"]
        with patch.dict(facility["levels"][1]["cost"], biomass=10):
            with self.assertRaises(OverflowError):
                self.repository.upgrade_facility("weapon_core")
        after = self.repository.get_colony_state()
        self.assertEqual(after["resources"], before["resources"])
        self.assertEqual(after["facilities"], before["facilities"])

    def test_history_items_and_total_share_one_snapshot(self):
        db.init_db(self.path)
        repo = self.repository
        repo.create_mission(MISSIONS[0])
        with closing(db.get_connection(self.path)) as reader:
            def write_between_reads(statement):
                if statement.startswith("SELECT * FROM mission_runs"):
                    with closing(db.get_connection(self.path)) as writer:
                        writer.execute("DELETE FROM mission_runs")

            reader.set_trace_callback(write_between_reads)
            with patch("backend.repository.get_connection", return_value=reader):
                result = repo.list_missions()
        self.assertEqual(result["total"], 1)
        self.assertEqual(len(result["items"]), 1)
        self.assertEqual(repo.list_missions()["total"], 0)

    def test_colony_tables_share_one_snapshot(self):
        db.init_db(self.path)
        repo = self.repository
        with closing(db.get_connection(self.path)) as reader:
            def settle_between_reads(statement):
                if statement.startswith("SELECT * FROM colony_facilities"):
                    repo.create_mission(MISSIONS[1])

            reader.set_trace_callback(settle_between_reads)

            # A settlement opens its own writer connection when the trace callback fires.
            with patch("backend.repository.get_connection", side_effect=[reader, db.get_connection(self.path)]):
                snapshot = repo.get_colony_state()
        self.assertEqual(snapshot["resources"]["energy"]["amount"], 0)
        self.assertIs(snapshot["sectors"][1]["unlocked"], False)
        self.assertEqual(snapshot["stats"]["total_missions"], 0)
        self.assertIs(repo.get_colony_state()["sectors"][1]["unlocked"], True)


class TestValidation(unittest.TestCase):
    def assert_invalid_json(self, raw):
        with self.assertRaises(APIError) as error:
            parse_json(raw)
        self.assertEqual((error.exception.status, error.exception.payload["error"]["code"]), (400, "INVALID_JSON"))

    def test_nonstandard_constants_duplicate_keys_invalid_utf8_and_deep_nesting(self):
        for raw in (
            b'{"value":NaN}', b'{"value":Infinity}', b'{"value":-Infinity}',
            b'{"value":1,"value":2}', br'{"a":{"x":1,"\u0078":2}}', b'{"value":"\xff"}',
            b'{"value":' + b"[" * 6000 + b"0" + b"]" * 6000 + b"}",
        ):
            with self.subTest(body=raw[:64]):
                self.assert_invalid_json(raw)

    def test_huge_integer_and_nonfinite_numbers_reach_field_validation(self):
        for token in (b"9" * 310, b"1e400", b"-1e400"):
            with self.subTest(token=token[:32]):
                parsed = parse_json(b'{"volume":' + token + b"}")
                if len(token) == 310:
                    self.assertEqual(parsed["volume"], 10 ** 310 - 1)
                with self.assertRaises(APIError) as error:
                    validate_preferences(parsed)
                self.assertEqual(error.exception.payload["error"]["code"], "VALIDATION_ERROR")
                self.assertIn("volume", error.exception.payload["error"]["details"])
        with self.assertRaises(APIError) as error:
            validate_mission(dict(MISSIONS[0], score=10 ** 310 - 1))
        self.assertIn("score", error.exception.payload["error"]["details"])

    def test_mission_bounds_and_strict_integer_types(self):
        original = MISSIONS[0]
        zeros = dict(
            original, score=0, max_combo=0, duration_sec=0, shattered_total=0, fever_shattered=0,
            crystals=dict.fromkeys(original["crystals"], 0), gestures=dict.fromkeys(original["gestures"], 0),
        )
        validate_mission(zeros)
        for key, value in (("score", True), ("max_combo", 1.0), ("duration_sec", 3601),
                           ("shattered_total", -1), ("client_run_id", "x" * 65), ("exit_reason", "unknown")):
            with self.subTest(key=key), self.assertRaises(APIError) as error:
                validate_mission(dict(zeros, **{key: value}))
            self.assertIn(key, error.exception.payload["error"]["details"])
        with self.assertRaises(APIError) as error:
            validate_mission(dict(zeros, gestures=dict(zeros["gestures"], orbital=False)))
        self.assertIn("gestures.orbital", error.exception.payload["error"]["details"])
