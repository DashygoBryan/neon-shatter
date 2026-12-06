import json
from contextlib import closing
from datetime import datetime

from . import catalog
from .db import get_connection, seed_colony, transaction, utc_timestamp
from .validation import APIError, MISSION_FIELDS, PREFERENCE_FIELDS, parse_json


MAX_SQLITE_INTEGER = 9223372036854775807
MISSION_JSON_FIELDS = ("first_clear_rewards", "total_rewards", "crystals", "gestures")
UPGRADE_ERRORS = {
    "MAX_LEVEL_REACHED": "Facility {facility_id} has already reached max level",
    "PREREQUISITE_NOT_MET": "Upgrade prerequisites are not met for {facility_id}",
    "INSUFFICIENT_RESOURCES": "Insufficient resources to upgrade {facility_id}",
}


def checked_add(value, delta):
    result = value + delta
    if not 0 <= result <= MAX_SQLITE_INTEGER:
        raise OverflowError("Colony counter is outside the SQLite integer range")
    return result


def encode_object(value):
    if not isinstance(value, dict):
        raise ValueError("Expected a JSON object")
    return json.dumps(value, allow_nan=False, separators=(",", ":"))


def decode_object(value):
    try:
        return parse_json(value.encode("utf-8"))
    except APIError as exc:
        raise ValueError("Stored JSON must be a valid object") from exc


def preferences_response(row):
    result = {name: row[name] for name in (*PREFERENCE_FIELDS, "updated_at")}
    result["sound_enabled"] = bool(result["sound_enabled"])
    return result


def module_response(row):
    return {
        "schema_version": row["schema_version"],
        "state": decode_object(row["state_json"]),
        "updated_at": row["updated_at"],
    }


def mission_response(row):
    result = dict(row)
    for field in MISSION_JSON_FIELDS:
        result[field] = decode_object(result.pop(field + "_json"))
    decode_object(result.pop("metadata_json"))
    for field in ("cleared", "first_clear_awarded"):
        result[field] = bool(result[field])
    return result


def facility_levels(connection):
    return dict(connection.execute("SELECT facility_id, level FROM colony_facilities"))


def resource_ledger(connection):
    return {
        row["resource_id"]: dict(row)
        for row in connection.execute("SELECT * FROM colony_resources ORDER BY resource_id")
    }


def sector_progress(connection):
    return {
        row["sector_id"]: dict(row)
        for row in connection.execute("SELECT * FROM sector_progress")
    }


def evaluate_upgrade(facility_id, levels, resources, sectors):
    balances = {rid: row["amount"] for rid, row in resources.items()}
    cleared = {sid for sid, row in sectors.items() if row["cleared"]}
    return catalog.evaluate_facility_upgrade(facility_id, levels, cleared, balances)


def colony_state(connection, today=None):
    if today is None:
        today = datetime.now().date().isoformat()
    resources = resource_ledger(connection)
    facility_rows = {
        row["facility_id"]: row for row in connection.execute("SELECT * FROM colony_facilities")
    }
    levels = {fid: row["level"] for fid, row in facility_rows.items()}
    progress = sector_progress(connection)
    facilities = []
    for facility in sorted(catalog.FACILITIES.values(), key=lambda entry: entry["display_order"]):
        fid = facility["id"]
        row = facility_rows[fid]
        status = evaluate_upgrade(fid, levels, resources, progress)
        del status["details"]
        facilities.append({
            "facility_id": fid,
            "level": row["level"],
            "max_level": facility["max_level"],
            **status,
            "state": decode_object(row["state_json"]),
            "updated_at": row["updated_at"],
        })
    sectors = []
    for sector in sorted(catalog.SECTORS.values(), key=lambda entry: entry["order"]):
        entry = progress[sector["id"]]
        for field in ("unlocked", "cleared", "first_clear_claimed"):
            entry[field] = bool(entry[field])
        sectors.append(entry)

    stats = dict(connection.execute(
        """
        SELECT COUNT(*) AS total_missions,
               COALESCE(SUM(cleared), 0) AS total_clears,
               COALESCE(SUM(shattered_total), 0) AS total_shattered,
               (SELECT COALESCE(SUM(shattered_total), 0) FROM mission_runs
                WHERE played_date = ?) AS today_shattered,
               COALESCE(MAX(score), 0) AS best_score,
               COALESCE(MAX(max_combo), 0) AS best_combo
        FROM mission_runs
        """,
        (today,),
    ).fetchone())
    stats.update(
        sectors_cleared=sum(sector["cleared"] for sector in sectors),
        total_sectors=len(sectors),
        total_stars=sum(sector["best_stars"] for sector in sectors),
        max_stars=sum(len(sector["star_thresholds"]) for sector in catalog.SECTORS.values()),
        today_date=today,
    )
    return {
        "colony_level": sum(levels[fid] for fid in catalog.FACILITIES),
        "max_colony_level": sum(facility["max_level"] for facility in catalog.FACILITIES.values()),
        "resources": resources,
        "facilities": facilities,
        "computed_modifiers": catalog.compute_modifiers(levels),
        "sectors": sectors,
        "modules": {
            row["module_id"]: module_response(row)
            for row in connection.execute("SELECT * FROM colony_modules ORDER BY module_id")
        },
        "stats": stats,
    }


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

    def get_colony_state(self):
        with closing(get_connection(self.db_path)) as connection, transaction(connection):
            return colony_state(connection)

    def upgrade_facility(self, facility_id):
        with closing(get_connection(self.db_path)) as connection, transaction(connection, write=True):
            if facility_id not in catalog.FACILITIES:
                raise APIError(
                    404, "FACILITY_NOT_FOUND", f"Facility {facility_id} not found",
                    {"facility_id": facility_id},
                )

            levels = facility_levels(connection)
            resources = resource_ledger(connection)
            status = evaluate_upgrade(facility_id, levels, resources, sector_progress(connection))
            reason = status["upgrade_block_reason"]
            if reason:
                raise APIError(
                    409, reason, UPGRADE_ERRORS[reason].format(facility_id=facility_id), status["details"]
                )

            timestamp = utc_timestamp()
            cost = status["next_level_cost"]
            for resource_id, required in cost.items():
                row = resources[resource_id]
                connection.execute(
                    """
                    UPDATE colony_resources SET amount = ?, total_spent = ?, updated_at = ?
                    WHERE resource_id = ?
                    """,
                    (
                        checked_add(row["amount"], -required),
                        checked_add(row["total_spent"], required),
                        timestamp, resource_id,
                    ),
                )
            previous_level = levels[facility_id]
            new_level = checked_add(previous_level, 1)
            connection.execute(
                "UPDATE colony_facilities SET level = ?, updated_at = ? WHERE facility_id = ?",
                (new_level, timestamp, facility_id),
            )
            return {
                "facility_id": facility_id,
                "previous_level": previous_level,
                "new_level": new_level,
                "spent": cost,
                "colony_state": colony_state(connection),
            }

    def create_mission(self, data):
        with closing(get_connection(self.db_path)) as connection, transaction(connection, write=True):
            sector_id = data["sector_id"]
            sector = catalog.SECTORS.get(sector_id)
            if sector is None:
                raise APIError(
                    404, "SECTOR_NOT_FOUND", f"Sector {sector_id} not found", {"sector_id": sector_id}
                )
            run_id = data["client_run_id"]
            if connection.execute(
                "SELECT 1 FROM mission_runs WHERE client_run_id = ?", (run_id,)
            ).fetchone():
                raise APIError(
                    409, "DUPLICATE_RUN", "Mission with this client_run_id already exists",
                    {"client_run_id": run_id},
                )
            progress = connection.execute(
                "SELECT * FROM sector_progress WHERE sector_id = ?", (sector_id,)
            ).fetchone()
            if not progress["unlocked"]:
                raise APIError(
                    403, "SECTOR_LOCKED", f"Sector {sector_id} is locked", {"sector_id": sector_id}
                )

            modifiers = catalog.compute_modifiers(facility_levels(connection))
            outcome = catalog.compute_mission_settlement(
                sector_id, data["crystals"], data["shattered_total"], data["fever_shattered"], modifiers
            )
            cleared = outcome["cleared"]
            first_clear = cleared and not progress["first_clear_claimed"]
            first_clear_rewards = sector["first_clear_rewards"] if first_clear else {}
            energy = outcome["mission_energy"]
            total_rewards = {"energy": energy}
            for resource_id, amount in first_clear_rewards.items():
                total_rewards[resource_id] = checked_add(total_rewards.get(resource_id, 0), amount)

            now = datetime.now().astimezone()
            timestamp = utc_timestamp(now)
            today = now.date().isoformat()
            resources = resource_ledger(connection)
            for resource_id, reward in total_rewards.items():
                row = resources[resource_id]
                connection.execute(
                    """
                    UPDATE colony_resources SET amount = ?, total_earned = ?, updated_at = ?
                    WHERE resource_id = ?
                    """,
                    (
                        checked_add(row["amount"], reward),
                        checked_add(row["total_earned"], reward),
                        timestamp, resource_id,
                    ),
                )
            stars = outcome["stars"]
            connection.execute(
                """
                UPDATE sector_progress
                SET cleared = ?, first_clear_claimed = ?, best_energy = ?, best_score = ?,
                    best_stars = ?, clear_count = ?, attempt_count = ?, updated_at = ?
                WHERE sector_id = ?
                """,
                (
                    cleared or progress["cleared"], first_clear or progress["first_clear_claimed"],
                    max(progress["best_energy"], energy), max(progress["best_score"], data["score"]),
                    max(progress["best_stars"], stars),
                    checked_add(progress["clear_count"], cleared),
                    checked_add(progress["attempt_count"], 1), timestamp, sector_id,
                ),
            )

            unlocked = []
            next_sector_id = sector["next_sector_id"]
            if first_clear and next_sector_id is not None:
                cursor = connection.execute(
                    """
                    UPDATE sector_progress SET unlocked = 1, updated_at = ?
                    WHERE sector_id = ? AND unlocked = 0
                    """,
                    (timestamp, next_sector_id),
                )
                if cursor.rowcount:
                    unlocked.append(next_sector_id)

            values = {name: data[name] for name in MISSION_FIELDS}
            values.update(
                outcome,
                first_clear_awarded=first_clear,
                first_clear_rewards_json=encode_object(first_clear_rewards),
                total_rewards_json=encode_object(total_rewards),
                crystals_json=encode_object(data["crystals"]),
                gestures_json=encode_object(data["gestures"]),
                metadata_json=encode_object({}),
                played_date=today,
                created_at=timestamp,
            )
            columns = ", ".join(values)
            placeholders = ", ".join("?" for _ in values)
            cursor = connection.execute(
                f"INSERT INTO mission_runs ({columns}) VALUES ({placeholders})", tuple(values.values())
            )
            mission = connection.execute(
                "SELECT * FROM mission_runs WHERE id = ?", (cursor.lastrowid,)
            ).fetchone()
            return {
                "mission": mission_response(mission),
                "settlement": {
                    "target_energy": sector["target_energy"],
                    "newly_cleared": cleared and not progress["cleared"],
                    "unlocked_sector_ids": unlocked,
                    "new_best_energy": energy > progress["best_energy"],
                    "new_best_stars": stars > progress["best_stars"],
                },
                "colony_state": colony_state(connection, today),
            }

    def list_missions(self, limit=10, sector_id=None):
        where = " WHERE sector_id = ?" if sector_id is not None else ""
        parameters = (sector_id,) if sector_id is not None else ()
        with closing(get_connection(self.db_path)) as connection, transaction(connection):
            total = connection.execute("SELECT COUNT(*) FROM mission_runs" + where, parameters)
            rows = connection.execute(
                "SELECT * FROM mission_runs" + where + " ORDER BY created_at DESC, id DESC LIMIT ?",
                (*parameters, limit),
            )
            return {
                "items": [mission_response(row) for row in rows],
                "total": total.fetchone()[0],
                "limit": limit,
                "sector_id": sector_id,
            }

    def reset_colony(self):
        with closing(get_connection(self.db_path)) as connection, transaction(connection, write=True):
            deleted_missions = connection.execute("DELETE FROM mission_runs").rowcount
            for table in ("colony_resources", "colony_facilities", "colony_modules", "sector_progress"):
                connection.execute(f"DELETE FROM {table}")
            seed_colony(connection, utc_timestamp())
            return {
                "reset": True,
                "deleted_missions": deleted_missions,
                "colony_state": colony_state(connection),
            }

    def get_module_state(self, module_id):
        with closing(get_connection(self.db_path)) as connection:
            row = connection.execute(
                "SELECT * FROM colony_modules WHERE module_id = ?", (module_id,)
            ).fetchone()
            return module_response(row) if row is not None else None

    def upsert_module_state(self, module_id, state, *, schema_version=1):
        with closing(get_connection(self.db_path)) as connection, transaction(connection, write=True):
            encoded = encode_object(state)
            timestamp = utc_timestamp()
            connection.execute(
                """
                INSERT INTO colony_modules (module_id, schema_version, state_json, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(module_id) DO UPDATE SET
                    schema_version = excluded.schema_version,
                    state_json = excluded.state_json,
                    updated_at = excluded.updated_at
                """,
                (module_id, schema_version, encoded, timestamp),
            )
            row = connection.execute(
                "SELECT * FROM colony_modules WHERE module_id = ?", (module_id,)
            ).fetchone()
            return module_response(row)
