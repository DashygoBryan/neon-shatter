import json
import math
import re
from decimal import Decimal
from urllib.parse import parse_qsl

from . import catalog


MAX_BODY_BYTES = 65536
MISSION_RANGES = {
    "score": (0, 999999999),
    "max_combo": (0, 999999),
    "duration_sec": (0, 3600),
    "shattered_total": (0, 999999),
    "fever_shattered": (0, 999999),
}
MISSION_FIELDS = ("client_run_id", "sector_id", "theme", "exit_reason", *MISSION_RANGES)
PREFERENCE_FIELDS = ("theme", "sound_enabled", "volume", "screen_shake")
READ_ONLY_FIELDS = {
    "id", "played_date", "created_at", "updated_at", "cleared", "stars",
    "first_clear_awarded", "base_energy_earned", "fever_energy_bonus", "mission_energy",
    "first_clear_rewards", "total_rewards", "metadata", "metadata_json",
}
CLIENT_ID = re.compile(r"[A-Za-z0-9_-]{8,64}")
CATALOG_ID_PATTERN = r"[a-z0-9_]{1,64}"
CATALOG_ID = re.compile(CATALOG_ID_PATTERN)
LIMIT = re.compile(r"[1-9][0-9]*")


class APIError(Exception):
    def __init__(self, status, code, message, details=None):
        super().__init__(message)
        self.status = status
        self.payload = {
            "error": {"code": code, "message": message, "details": details or {}}
        }


def invalid_json():
    return APIError(400, "INVALID_JSON", "Request body must be a valid JSON object")


def invalid_fields(details):
    return APIError(400, "VALIDATION_ERROR", "Validation failed", details)


def reject_constant(token):
    raise ValueError(f"Invalid JSON constant: {token}")


def parse_integer(token):
    # Decimal keeps valid JSON integers exact on runtimes with an int digit limit.
    return int(token) if len(token) <= 19 else int(Decimal(token))


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON key")
        result[key] = value
    return result


def parse_json(raw, *, allow_empty=False):
    if allow_empty and not raw:
        return {}
    try:
        data = json.loads(
            raw.decode("utf-8"), parse_constant=reject_constant, parse_int=parse_integer,
            object_pairs_hook=unique_object,
        )
    except (ValueError, RecursionError) as exc:
        raise invalid_json() from exc
    if not isinstance(data, dict):
        raise invalid_json()
    return data


def validate_no_query(query):
    if query:
        raise APIError(400, "INVALID_QUERY", "This endpoint does not accept query parameters")


def mission_query(query):
    limit, sector_id = 10, None
    if not query:
        return limit, sector_id
    try:
        pairs = parse_qsl(
            query, keep_blank_values=True, strict_parsing=True, errors="strict", max_num_fields=2
        )
    except ValueError as exc:
        raise APIError(400, "INVALID_QUERY", "Invalid query parameter") from exc

    errors = {}
    seen = set()
    for key, value in pairs:
        if key in seen:
            errors[key] = "duplicate query parameter"
        elif key == "limit":
            if len(value) <= 2 and LIMIT.fullmatch(value) and int(value) <= 50:
                limit = int(value)
            else:
                errors[key] = "must be an integer between 1 and 50"
        elif key == "sector_id":
            if value in catalog.SECTORS:
                sector_id = value
            else:
                errors[key] = "must be a known sector_id"
        else:
            errors[key] = "unknown query parameter"
        seen.add(key)
    if errors:
        raise APIError(400, "INVALID_QUERY", "Invalid query parameter", errors)
    return limit, sector_id


def is_integer(value, minimum, maximum):
    return isinstance(value, int) and not isinstance(value, bool) and minimum <= value <= maximum


def is_unit_number(value):
    if isinstance(value, int):
        return is_integer(value, 0, 1)
    return isinstance(value, float) and math.isfinite(value) and 0.0 <= value <= 1.0


def check_fields(data, allowed, errors, prefix=""):
    for name in sorted(data.keys() - set(allowed)):
        errors[prefix + name] = (
            "read-only field" if not prefix and name in READ_ONLY_FIELDS else "unknown field"
        )


def check_theme(value, errors):
    if not isinstance(value, str) or value not in catalog.THEMES:
        errors["theme"] = "must be one of: " + ", ".join(catalog.THEMES)


def validate_preferences(data):
    errors = {}
    check_fields(data, PREFERENCE_FIELDS, errors)
    if not data:
        errors["body"] = "must contain at least one writable field"
    if "theme" in data:
        check_theme(data["theme"], errors)
    if "sound_enabled" in data and not isinstance(data["sound_enabled"], bool):
        errors["sound_enabled"] = "must be a boolean"
    for name in ("volume", "screen_shake"):
        if name in data and not is_unit_number(data[name]):
            errors[name] = "must be a number between 0.0 and 1.0"
    if errors:
        raise invalid_fields(errors)


def check_counter(data, name, bounds, errors, prefix=""):
    if name not in data:
        errors[prefix + name] = "is required"
    elif not is_integer(data[name], *bounds):
        lower, upper = bounds
        errors[prefix + name] = f"must be an integer between {lower} and {upper}"


def check_counters(data, group, fields, errors):
    if group not in data:
        errors[group] = "is required"
        return False
    counters = data[group]
    if not isinstance(counters, dict):
        errors[group] = "must be an object"
        return False
    prefix = group + "."
    check_fields(counters, fields, errors, prefix)
    for name in fields:
        check_counter(counters, name, (0, 999999), errors, prefix)
    return all(prefix + name not in errors for name in fields)


def validate_action(data):
    errors = {}
    check_fields(data, (), errors)
    if errors:
        raise invalid_fields(errors)


def validate_mission(data):
    errors = {}
    check_fields(data, (*MISSION_FIELDS, "crystals", "gestures"), errors)
    for name in ("client_run_id", "sector_id", "theme", "exit_reason"):
        if name not in data:
            errors[name] = "is required"
    for name, pattern, message in (
        ("client_run_id", CLIENT_ID, "must match [A-Za-z0-9_-] and be 8 to 64 characters long"),
        ("sector_id", CATALOG_ID, "must match [a-z0-9_] and be 1 to 64 characters long"),
    ):
        if name in data and (not isinstance(data[name], str) or not pattern.fullmatch(data[name])):
            errors[name] = message
    if "theme" in data:
        check_theme(data["theme"], errors)
    if "exit_reason" in data and data["exit_reason"] not in ("completed", "retreated"):
        errors["exit_reason"] = "must be one of: completed, retreated"

    for name, bounds in MISSION_RANGES.items():
        check_counter(data, name, bounds, errors)
    crystals_valid = check_counters(data, "crystals", catalog.CRYSTALS, errors)
    check_counters(data, "gestures", catalog.GESTURES, errors)
    if "shattered_total" not in errors:
        shattered = data["shattered_total"]
        if "fever_shattered" not in errors and data["fever_shattered"] > shattered:
            errors["fever_shattered"] = "must be less than or equal to shattered_total"
        if crystals_valid:
            total = sum(data["crystals"][name] for name in catalog.CRYSTALS)
            if shattered != total:
                errors["shattered_total"] = f"must equal the sum of crystals ({total})"
    if errors:
        raise invalid_fields(errors)
