import json
import math
import re
from decimal import Decimal
from urllib.parse import parse_qsl


MAX_BODY_BYTES = 65536
MAX_SESSION_ID = 9223372036854775807
THEMES = ("cyber_cyan_pink", "aurora_violet_blue", "lava_amber")
CRYSTALS = ("glass_shard", "prism_block", "titan_core", "nova_core")
GESTURES = ("smash", "slash", "shockwave")
SESSION_RANGES = {
    "max_wave": (1, 9999),
    "score": (0, 999999999),
    "max_combo": (0, 999999),
    "duration_sec": (0, 86400),
    "shattered_total": (0, 999999),
}
PREFERENCE_FIELDS = ("theme", "sound_enabled", "volume", "screen_shake")
READ_ONLY_FIELDS = {"id", "played_date", "created_at", "updated_at"}
CLIENT_ID = re.compile(r"[A-Za-z0-9_-]{8,64}")
ASCII_DIGITS = re.compile(r"[0-9]+")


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


def parse_json(raw):
    try:
        data = json.loads(
            raw.decode("utf-8"), parse_constant=reject_constant, parse_int=parse_integer
        )
    except (ValueError, RecursionError) as exc:
        raise invalid_json() from exc
    if not isinstance(data, dict):
        raise invalid_json()
    return data


def bounded_positive_decimal(text, maximum):
    if not ASCII_DIGITS.fullmatch(text):
        return None
    digits = text.lstrip("0")
    if not digits or len(digits) > len(str(maximum)):
        return None
    value = int(digits)
    return value if value <= maximum else None


def session_limit(query):
    if not query:
        return 10
    try:
        fields = parse_qsl(query, keep_blank_values=True, strict_parsing=True)
    except ValueError:
        fields = []
    if len(fields) == 1 and fields[0][0] == "limit":
        limit = bounded_positive_decimal(fields[0][1], 50)
        if limit is not None:
            return limit
    raise APIError(
        400, "INVALID_QUERY", "Invalid query parameter",
        {"limit": "must be an integer between 1 and 50"},
    )


def is_integer(value, minimum, maximum):
    return isinstance(value, int) and not isinstance(value, bool) and minimum <= value <= maximum


def is_unit_number(value):
    if isinstance(value, int):
        return is_integer(value, 0, 1)
    return isinstance(value, float) and math.isfinite(value) and 0.0 <= value <= 1.0


def check_fields(data, allowed, errors, prefix=""):
    for name in data.keys() - set(allowed):
        errors[prefix + name] = (
            "read-only field" if not prefix and name in READ_ONLY_FIELDS else "unknown field"
        )


def check_theme(value, errors):
    if not isinstance(value, str) or value not in THEMES:
        errors["theme"] = "must be one of: " + ", ".join(THEMES)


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


def validate_session(data, *, creating):
    errors = {}
    check_fields(data, (*SESSION_RANGES, "theme", "client_session_id", "crystals", "gestures"), errors)
    if "client_session_id" in data:
        client_id = data["client_session_id"]
        if not isinstance(client_id, str) or not CLIENT_ID.fullmatch(client_id):
            errors["client_session_id"] = "must match [A-Za-z0-9_-] and be 8 to 64 characters long"
    elif creating:
        errors["client_session_id"] = "is required"
    if "theme" in data:
        check_theme(data["theme"], errors)
    else:
        errors["theme"] = "is required"
    for name, bounds in SESSION_RANGES.items():
        check_counter(data, name, bounds, errors)
    crystals_valid = check_counters(data, "crystals", CRYSTALS, errors)
    check_counters(data, "gestures", GESTURES, errors)
    if crystals_valid and "shattered_total" not in errors:
        total = sum(data["crystals"][name] for name in CRYSTALS)
        if data["shattered_total"] != total:
            errors["shattered_total"] = f"must equal the sum of crystals ({total})"
    if errors:
        raise invalid_fields(errors)
