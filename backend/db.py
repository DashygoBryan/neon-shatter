import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path


SCHEMA_V1 = (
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


def init_db(db_path):
    db_path = Path(db_path)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with closing(get_connection(db_path)) as connection:
        connection.execute("PRAGMA journal_mode = WAL").fetchone()
        with transaction(connection, write=True):
            cursor = connection.cursor()
            version = cursor.execute("PRAGMA user_version").fetchone()[0]
            if version == 0:
                for statement in SCHEMA_V1:
                    cursor.execute(statement)
            cursor.execute(
                "INSERT OR IGNORE INTO preferences (id, updated_at) VALUES (1, ?)",
                (utc_timestamp(),),
            )
            if version == 0:
                cursor.execute("PRAGMA user_version = 1")
