from contextlib import closing
from datetime import datetime, timezone

from .db import get_connection, transaction, utc_timestamp
from .validation import APIError, PREFERENCE_FIELDS, SESSION_RANGES, invalid_fields


CRYSTAL_COLUMNS = {
    "glass_shard": "shattered_glass",
    "prism_block": "shattered_prism",
    "titan_core": "shattered_titan",
    "nova_core": "shattered_nova",
}
GESTURE_COLUMNS = {
    "smash": "gesture_smash",
    "slash": "gesture_slash",
    "shockwave": "gesture_shockwave",
}
SESSION_FIELDS = ("theme", *SESSION_RANGES)
SESSION_METADATA = ("id", "client_session_id", "played_date", "created_at", "updated_at")


def preferences_response(row):
    result = {name: row[name] for name in (*PREFERENCE_FIELDS, "updated_at")}
    result["sound_enabled"] = bool(result["sound_enabled"])
    return result


def group_response(row, columns):
    return {name: row[column] for name, column in columns.items()}


def session_response(row):
    result = {name: row[name] for name in (*SESSION_METADATA, *SESSION_FIELDS)}
    result["crystals"] = group_response(row, CRYSTAL_COLUMNS)
    result["gestures"] = group_response(row, GESTURE_COLUMNS)
    return result


def session_values(data):
    values = {name: data[name] for name in SESSION_FIELDS}
    for group, columns in (("crystals", CRYSTAL_COLUMNS), ("gestures", GESTURE_COLUMNS)):
        values.update({column: data[group][name] for name, column in columns.items()})
    return values


def find_session(connection, session_id):
    row = connection.execute(
        "SELECT * FROM sessions WHERE id = ?", (session_id,)
    ).fetchone()
    if row is None:
        raise APIError(404, "SESSION_NOT_FOUND", f"Session {session_id} not found")
    return row


class Repository:
    def __init__(self, db_path):
        self.db_path = db_path

    def health(self):
        with closing(get_connection(self.db_path)) as connection:
            version = connection.execute("PRAGMA user_version").fetchone()[0]
        return {
            "status": "ok",
            "database": "ok",
            "schema_version": version,
            "timestamp": utc_timestamp(),
        }

    def get_preferences(self):
        with closing(get_connection(self.db_path)) as connection:
            row = connection.execute("SELECT * FROM preferences WHERE id = 1").fetchone()
        return preferences_response(row)

    def update_preferences(self, data):
        with closing(get_connection(self.db_path)) as connection, transaction(connection, write=True):
            values = {name: data[name] for name in PREFERENCE_FIELDS if name in data}
            values["updated_at"] = utc_timestamp()
            assignments = ", ".join(f"{name} = ?" for name in values)
            connection.execute(
                f"UPDATE preferences SET {assignments} WHERE id = 1", tuple(values.values())
            )
            row = connection.execute("SELECT * FROM preferences WHERE id = 1").fetchone()
            return preferences_response(row)

    def create_session(self, data):
        with closing(get_connection(self.db_path)) as connection, transaction(connection, write=True):
            now = datetime.now(timezone.utc).astimezone()
            timestamp = utc_timestamp(now)
            values = session_values(data)
            values.update(
                client_session_id=data["client_session_id"],
                played_date=now.date().isoformat(),
                created_at=timestamp,
                updated_at=timestamp,
            )
            columns = ", ".join(values)
            placeholders = ", ".join("?" for _ in values)
            cursor = connection.execute(
                f"INSERT INTO sessions ({columns}) VALUES ({placeholders}) "
                "ON CONFLICT(client_session_id) DO NOTHING",
                tuple(values.values()),
            )
            if cursor.rowcount == 0:
                raise APIError(
                    409, "DUPLICATE_SESSION", "Session with this client_session_id already exists",
                    {"client_session_id": data["client_session_id"]},
                )
            return session_response(find_session(connection, cursor.lastrowid))

    def get_session(self, session_id):
        with closing(get_connection(self.db_path)) as connection:
            return session_response(find_session(connection, session_id))

    def update_session(self, session_id, data):
        with closing(get_connection(self.db_path)) as connection, transaction(connection, write=True):
            row = find_session(connection, session_id)
            if data.get("client_session_id", row["client_session_id"]) != row["client_session_id"]:
                raise invalid_fields({"client_session_id": "must match the existing client_session_id"})
            values = session_values(data)
            values["updated_at"] = max(utc_timestamp(), row["created_at"])
            assignments = ", ".join(f"{name} = ?" for name in values)
            connection.execute(
                f"UPDATE sessions SET {assignments} WHERE id = ?",
                (*values.values(), session_id),
            )
            return session_response(find_session(connection, session_id))

    def list_sessions(self, limit):
        with closing(get_connection(self.db_path)) as connection, transaction(connection):
            total = connection.execute("SELECT COUNT(*) FROM sessions").fetchone()[0]
            rows = connection.execute(
                "SELECT * FROM sessions ORDER BY created_at DESC, id DESC LIMIT ?", (limit,)
            ).fetchall()
        return {"items": [session_response(row) for row in rows], "total": total, "limit": limit}

    def delete_sessions(self):
        with closing(get_connection(self.db_path)) as connection, transaction(connection, write=True):
            return {"deleted_count": connection.execute("DELETE FROM sessions").rowcount}

    def summary(self):
        today = datetime.now().date().isoformat()
        counters = (*CRYSTAL_COLUMNS.values(), *GESTURE_COLUMNS.values())
        totals = ", ".join(f"COALESCE(SUM({name}), 0) AS {name}" for name in counters)
        with closing(get_connection(self.db_path)) as connection:
            row = connection.execute(
                f"""
                SELECT COUNT(*) AS total_sessions,
                       COALESCE(SUM(shattered_total), 0) AS total_shattered,
                       (SELECT COALESCE(SUM(shattered_total), 0)
                        FROM sessions WHERE played_date = ?) AS today_shattered,
                       COALESCE(SUM(duration_sec), 0) AS total_duration_sec,
                       COALESCE(MAX(score), 0) AS best_score,
                       COALESCE(MAX(max_combo), 0) AS best_combo,
                       COALESCE(MAX(max_wave), 0) AS best_wave,
                       {totals}
                FROM sessions
                """,
                (today,),
            ).fetchone()
        result = dict(row)
        result["crystals"] = {name: result.pop(column) for name, column in CRYSTAL_COLUMNS.items()}
        result["gestures"] = {name: result.pop(column) for name, column in GESTURE_COLUMNS.items()}
        result["today_date"] = today
        return result
