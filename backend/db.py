import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path

from . import catalog


PREFERENCES_SCHEMA = """
CREATE TABLE IF NOT EXISTS preferences (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    theme TEXT NOT NULL DEFAULT 'cyber_cyan_pink'
        CHECK (theme IN ('cyber_cyan_pink', 'aurora_violet_blue', 'lava_amber')),
    sound_enabled INTEGER NOT NULL DEFAULT 1 CHECK (sound_enabled IN (0, 1)),
    volume REAL NOT NULL DEFAULT 0.75 CHECK (volume >= 0.0 AND volume <= 1.0),
    screen_shake REAL NOT NULL DEFAULT 0.7 CHECK (screen_shake >= 0.0 AND screen_shake <= 1.0),
    updated_at TEXT NOT NULL
)
"""

SCHEMA_V2 = (
    """
    CREATE TABLE IF NOT EXISTS colony_resources (
        resource_id TEXT PRIMARY KEY NOT NULL,
        amount INTEGER NOT NULL DEFAULT 0 CHECK (typeof(amount) = 'integer' AND amount >= 0),
        total_earned INTEGER NOT NULL DEFAULT 0 CHECK (typeof(total_earned) = 'integer' AND total_earned >= 0),
        total_spent INTEGER NOT NULL DEFAULT 0 CHECK (typeof(total_spent) = 'integer' AND total_spent >= 0),
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS colony_facilities (
        facility_id TEXT PRIMARY KEY NOT NULL,
        level INTEGER NOT NULL DEFAULT 0 CHECK (typeof(level) = 'integer' AND level >= 0),
        state_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS colony_modules (
        module_id TEXT PRIMARY KEY NOT NULL,
        schema_version INTEGER NOT NULL DEFAULT 1 CHECK (typeof(schema_version) = 'integer' AND schema_version >= 1),
        state_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS sector_progress (
        sector_id TEXT PRIMARY KEY NOT NULL,
        unlocked INTEGER NOT NULL DEFAULT 0 CHECK (unlocked IN (0, 1)),
        cleared INTEGER NOT NULL DEFAULT 0 CHECK (cleared IN (0, 1)),
        first_clear_claimed INTEGER NOT NULL DEFAULT 0 CHECK (first_clear_claimed IN (0, 1)),
        best_energy INTEGER NOT NULL DEFAULT 0 CHECK (typeof(best_energy) = 'integer' AND best_energy >= 0),
        best_score INTEGER NOT NULL DEFAULT 0 CHECK (typeof(best_score) = 'integer' AND best_score >= 0),
        best_stars INTEGER NOT NULL DEFAULT 0 CHECK (typeof(best_stars) = 'integer' AND best_stars >= 0 AND best_stars <= 3),
        clear_count INTEGER NOT NULL DEFAULT 0 CHECK (typeof(clear_count) = 'integer' AND clear_count >= 0),
        attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (typeof(attempt_count) = 'integer' AND attempt_count >= 0),
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS mission_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_run_id TEXT NOT NULL UNIQUE,
        sector_id TEXT NOT NULL,
        theme TEXT NOT NULL
            CHECK (theme IN ('cyber_cyan_pink', 'aurora_violet_blue', 'lava_amber')),
        exit_reason TEXT NOT NULL
            CHECK (exit_reason IN ('completed', 'retreated')),
        cleared INTEGER NOT NULL CHECK (cleared IN (0, 1)),
        stars INTEGER NOT NULL CHECK (stars >= 0 AND stars <= 3),
        first_clear_awarded INTEGER NOT NULL DEFAULT 0 CHECK (first_clear_awarded IN (0, 1)),
        score INTEGER NOT NULL CHECK (score >= 0),
        max_combo INTEGER NOT NULL CHECK (max_combo >= 0),
        duration_sec INTEGER NOT NULL CHECK (duration_sec >= 0),
        shattered_total INTEGER NOT NULL CHECK (shattered_total >= 0),
        fever_shattered INTEGER NOT NULL DEFAULT 0 CHECK (fever_shattered >= 0),
        base_energy_earned INTEGER NOT NULL CHECK (typeof(base_energy_earned) = 'integer' AND base_energy_earned >= 0),
        fever_energy_bonus INTEGER NOT NULL DEFAULT 0 CHECK (typeof(fever_energy_bonus) = 'integer' AND fever_energy_bonus >= 0),
        mission_energy INTEGER NOT NULL CHECK (typeof(mission_energy) = 'integer' AND mission_energy >= 0),
        first_clear_rewards_json TEXT NOT NULL DEFAULT '{}',
        total_rewards_json TEXT NOT NULL DEFAULT '{}',
        crystals_json TEXT NOT NULL,
        gestures_json TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        played_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        CHECK (fever_shattered <= shattered_total),
        CHECK (mission_energy = base_energy_earned + fever_energy_bonus)
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_mission_runs_created_at ON mission_runs (created_at DESC, id DESC)",
    "CREATE INDEX IF NOT EXISTS idx_mission_runs_sector_created ON mission_runs (sector_id, created_at DESC, id DESC)",
    "CREATE INDEX IF NOT EXISTS idx_mission_runs_played_date ON mission_runs (played_date)",
)


def utc_timestamp(instant=None):
    if instant is None:
        instant = datetime.now(timezone.utc)
    return instant.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def get_connection(db_path):
    connection = sqlite3.connect(db_path, isolation_level=None)
    try:
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("PRAGMA busy_timeout = 5000")
        connection.row_factory = sqlite3.Row
    except BaseException:
        connection.close()
        raise
    return connection


@contextmanager
def transaction(connection, *, write=False):
    with connection:
        connection.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        yield connection


def seed_colony(connection, timestamp):
    for resource_id, resource in catalog.RESOURCES.items():
        connection.execute(
            "INSERT OR IGNORE INTO colony_resources (resource_id, amount, updated_at) VALUES (?, ?, ?)",
            (resource_id, resource["initial_amount"], timestamp),
        )
    for facility_id, facility in catalog.FACILITIES.items():
        connection.execute(
            "INSERT OR IGNORE INTO colony_facilities (facility_id, level, updated_at) VALUES (?, ?, ?)",
            (facility_id, facility["initial_level"], timestamp),
        )
    for sector_id in catalog.SECTORS:
        connection.execute(
            "INSERT OR IGNORE INTO sector_progress (sector_id, unlocked, updated_at) VALUES (?, ?, ?)",
            (sector_id, sector_id == "sector_1", timestamp),
        )


def init_db(db_path):
    db_path = Path(db_path)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with closing(get_connection(db_path)) as connection:
        mode = connection.execute("PRAGMA journal_mode = WAL").fetchone()[0]
        if mode.lower() != "wal":
            raise RuntimeError(f"Could not enable SQLite WAL mode (got {mode!r})")
        with transaction(connection, write=True):
            version = connection.execute("PRAGMA user_version").fetchone()[0]
            if version > 2:
                raise RuntimeError(f"Incompatible SQLite schema version {version}; maximum supported is 2")
            if version == 0:
                connection.execute(PREFERENCES_SCHEMA)
            if version < 2:
                for statement in SCHEMA_V2:
                    connection.execute(statement)
            timestamp = utc_timestamp()
            connection.execute(
                "INSERT OR IGNORE INTO preferences (id, updated_at) VALUES (1, ?)", (timestamp,)
            )
            seed_colony(connection, timestamp)
            if version < 2:
                connection.execute("PRAGMA user_version = 2")
