import math


RESOURCES = {
    "energy": {
        "id": "energy",
        "name": "晶能",
        "code": "ENG",
        "unit": "⚡",
        "description": "从外星霓虹晶块提纯的高能结晶，是前哨站扩建与科技升级的核心能源。",
        "initial_amount": 0,
        "display_order": 1,
    },
}
THEMES = ("cyber_cyan_pink", "aurora_violet_blue", "lava_amber")
GESTURES = ("smash", "slash", "shockwave", "orbital")


def _crystal(id, name, hp, score, energy, radius_min, radius_max, tags, special=None):
    return {
        "id": id, "name": name, "base_hp": hp, "base_score": score, "base_energy": energy,
        "radius_min": radius_min, "radius_max": radius_max, "tags": tags, "special": special,
    }


CRYSTALS = {
    "glass_shard": _crystal("glass_shard", "轻脆晶片", 1, 100, 4, 18, 26, ["fragile", "swarm"]),
    "prism_block": _crystal("prism_block", "棱镜晶块", 3, 260, 12, 28, 36, ["armored", "refractive"]),
    "titan_core": _crystal("titan_core", "重装晶核", 6, 600, 32, 42, 52, ["heavy", "high_yield"]),
    "nova_core": _crystal(
        "nova_core", "连锁爆破核", 1, 350, 18, 26, 32, ["volatile", "chain"],
        {"type": "nova_chain", "blast_radius": 220, "blast_damage": 3, "chain_delay_ms": 80},
    ),
}


def _facility(
    id, name, subtitle, category, description, order, initial_level, effect_keys, levels,
    *, cleared_sectors=(),
):
    return {
        "id": id,
        "name": name,
        "subtitle": subtitle,
        "category": category,
        "description": description,
        "initial_level": initial_level,
        "max_level": initial_level + len(levels) - 1,
        "display_order": order,
        "unlock_requirements": {"cleared_sectors": list(cleared_sectors), "facility_levels": {}},
        "levels": [
            {"level": level, "cost": cost, "effects": dict(zip(effect_keys, effects)), "summary": summary}
            for level, (cost, effects, summary) in enumerate(levels, initial_level)
        ],
    }


FACILITIES = {
    "weapon_core": _facility(
        "weapon_core", "武器能源核心", "Weapon Core", "combat",
        "强化全部手势攻击输出，击穿高硬度矿脉。", 1, 1,
        ("damage_multiplier", "smash_damage", "slash_damage", "shockwave_min_damage", "shockwave_max_damage"),
        [
            ({}, (1.0, 3, 1, 2, 5), "基础火力（重击 3 / 切割 1 / 冲击波 2~5）"),
            ({"energy": 100}, (1.4, 4, 2, 3, 7), "火力 x1.4（重击 4 / 切割 2 / 冲击波 3~7）"),
            ({"energy": 240}, (1.8, 6, 2, 4, 9), "火力 x1.8（重击 6 / 切割 2 / 冲击波 4~9）"),
            ({"energy": 480}, (2.4, 8, 3, 5, 12), "火力 x2.4（重击 8 / 切割 3 / 冲击波 5~12）"),
            ({"energy": 850}, (3.0, 10, 3, 7, 16), "满载火力 x3.0（重击 10 / 切割 3 / 冲击波 7~16）"),
        ],
    ),
    "energy_refinery": _facility(
        "energy_refinery", "晶能熔炉", "Energy Refinery", "economy",
        "提高每次星域出击的基础晶能产出。", 2, 0,
        ("energy_multiplier",),
        [
            ({}, (1.0,), "基础晶能产出 x1.0"),
            ({"energy": 80}, (1.2,), "晶能产出 x1.2"),
            ({"energy": 200}, (1.4,), "晶能产出 x1.4"),
            ({"energy": 400}, (1.6,), "晶能产出 x1.6"),
            ({"energy": 700}, (1.8,), "晶能产出 x1.8"),
            ({"energy": 1100}, (2.0,), "晶能产出 x2.0"),
        ],
    ),
    "resonance_spire": _facility(
        "resonance_spire", "共振放大塔", "Resonance Spire", "synergy",
        "延长连击窗口并增强狂热期间的得分与晶能收益。", 3, 0,
        ("combo_window_sec", "fever_threshold", "fever_score_multiplier", "fever_energy_bonus_rate"),
        [
            ({}, (2.2, 12, 1.25, 0.0), "连击窗口 2.2 秒，狂热得分 x1.25"),
            ({"energy": 90}, (2.5, 12, 1.4, 0.08), "连击窗口 2.5 秒，狂热晶能 +8%"),
            ({"energy": 210}, (2.8, 11, 1.55, 0.16), "连击窗口 2.8 秒，狂热晶能 +16%"),
            ({"energy": 420}, (3.1, 11, 1.7, 0.24), "连击窗口 3.1 秒，狂热晶能 +24%"),
            ({"energy": 720}, (3.4, 10, 1.85, 0.32), "连击窗口 3.4 秒，狂热晶能 +32%"),
            ({"energy": 1150}, (3.7, 10, 2.0, 0.4), "连击窗口 3.7 秒，狂热晶能 +40%"),
        ],
    ),
    "orbital_harvester": _facility(
        "orbital_harvester", "轨道采集阵列", "Orbital Harvester", "automation",
        "部署自动开火的轨道激光，协助击碎战场上的晶块。", 4, 0,
        ("orbital_enabled", "orbital_interval_sec", "orbital_damage", "orbital_beams"),
        [
            ({}, (False, 0.0, 0, 0), "轨道激光未部署"),
            ({"energy": 140}, (True, 4.5, 2, 1), "每 4.5 秒发射 1 束激光，单束伤害 2"),
            ({"energy": 300}, (True, 3.6, 3, 1), "每 3.6 秒发射 1 束激光，单束伤害 3"),
            ({"energy": 540}, (True, 2.9, 4, 2), "每 2.9 秒发射 2 束激光，单束伤害 4"),
            ({"energy": 880}, (True, 2.3, 6, 2), "每 2.3 秒发射 2 束激光，单束伤害 6"),
            ({"energy": 1350}, (True, 1.8, 8, 3), "每 1.8 秒发射 3 束激光，单束伤害 8"),
        ],
        cleared_sectors=("sector_1",),
    ),
}


def _sector(
    id, order, name, subtitle, description, duration, calm, surge, hp, energy, thresholds,
    rewards, next_sector_id, weights,
):
    return {
        "id": id,
        "order": order,
        "name": name,
        "subtitle": subtitle,
        "description": description,
        "duration_sec": duration,
        "phases": {"calm_sec": calm, "warning_sec": 2.4, "surge_sec": surge, "cooldown_sec": 6.0},
        "hp_multiplier": hp,
        "energy_multiplier": energy,
        "target_energy": thresholds[0],
        "star_thresholds": thresholds,
        "first_clear_rewards": rewards,
        "next_sector_id": next_sector_id,
        "spawn_weights": dict(zip(("glass_shard", "prism_block", "titan_core", "nova_core"), weights)),
    }


SECTORS = {
    "sector_1": _sector(
        "sector_1", 1, "浅层碎晶带", "Shallow Shard Belt",
        "前哨站外围的浅层霓虹矿带，晶块轻脆易碎，适合建立首批能源储备。",
        45, 12.0, 24.6, 1.0, 1.0, [160, 260, 380], {"energy": 120}, "sector_2", (65, 22, 5, 8),
    ),
    "sector_2": _sector(
        "sector_2", 2, "折射棱镜环", "Refraction Prism Ring", "棱镜晶块密集分布的环形矿带。",
        48, 12.0, 27.6, 1.25, 1.25, [320, 480, 680], {"energy": 200}, "sector_3", (48, 32, 10, 10),
    ),
    "sector_3": _sector(
        "sector_3", 3, "高能裂谷", "High-Energy Rift", "裂谷深处聚集着高能晶核与连锁爆破核。",
        52, 13.0, 30.6, 1.5, 1.5, [520, 760, 1050], {"energy": 320}, "sector_4", (36, 32, 18, 14),
    ),
    "sector_4": _sector(
        "sector_4", 4, "钛晶矿脉区", "Titan Vein Expanse", "高硬度的重装晶核沿矿脉成片分布。",
        55, 13.0, 33.6, 1.9, 1.85, [820, 1180, 1600], {"energy": 480}, "sector_5", (28, 32, 26, 14),
    ),
    "sector_5": _sector(
        "sector_5", 5, "脉冲星震带", "Pulsar Quake Zone", "脉冲星震带中的高硬度晶核蕴藏丰厚晶能。",
        58, 14.0, 35.6, 2.4, 2.2, [1200, 1700, 2300], {"energy": 700}, "sector_6", (24, 30, 28, 18),
    ),
    "sector_6": _sector(
        "sector_6", 6, "深空母脉核心", "Deep Motherlode Core", "矿脉深处的核心区域，富集重装晶核和爆破核。",
        60, 14.0, 37.6, 3.0, 2.6, [1750, 2450, 3300], {"energy": 1000}, None, (20, 28, 32, 20),
    ),
}


def get_catalog():
    return {
        "catalog_version": "2.0",
        "themes": list(THEMES),
        "gestures": list(GESTURES),
        "resources": sorted(RESOURCES.values(), key=lambda entry: entry["display_order"]),
        "crystals": list(CRYSTALS.values()),
        "facilities": sorted(FACILITIES.values(), key=lambda entry: entry["display_order"]),
        "sectors": sorted(SECTORS.values(), key=lambda entry: entry["order"]),
    }


def compute_crystal_hp(base_hp, hp_multiplier):
    return max(1, math.floor(base_hp * hp_multiplier + 0.5))


def _level_definition(facility, level):
    return next(entry for entry in facility["levels"] if entry["level"] == level)


def compute_modifiers(facility_levels):
    modifiers = {}
    for facility_id, facility in FACILITIES.items():
        level = facility_levels.get(facility_id, facility["initial_level"])
        modifiers.update(_level_definition(facility, level)["effects"])
    return modifiers


def compute_mission_settlement(sector_id, crystals, shattered_total, fever_shattered, modifiers):
    sector = SECTORS[sector_id]
    raw_energy = sum(crystals[cid] * crystal["base_energy"] for cid, crystal in CRYSTALS.items())
    sector_pct = round(sector["energy_multiplier"] * 100)
    refinery_pct = round(modifiers["energy_multiplier"] * 100)
    fever_pct = round(modifiers["fever_energy_bonus_rate"] * 100)
    base_energy = raw_energy * sector_pct * refinery_pct // 10000
    fever_bonus = base_energy * fever_shattered * fever_pct // (shattered_total * 100) if shattered_total else 0
    mission_energy = base_energy + fever_bonus
    return {
        "base_energy_earned": base_energy,
        "fever_energy_bonus": fever_bonus,
        "mission_energy": mission_energy,
        "stars": sum(mission_energy >= threshold for threshold in sector["star_thresholds"]),
        "cleared": mission_energy >= sector["target_energy"],
    }


def evaluate_facility_upgrade(facility_id, facility_levels, cleared_sectors, balances):
    facility = FACILITIES[facility_id]
    level = facility_levels[facility_id]
    maximum = facility["max_level"]
    requirements = facility["unlock_requirements"]
    missing_sectors = [sid for sid in requirements["cleared_sectors"] if sid not in cleared_sectors]
    missing_levels = {
        fid: required for fid, required in requirements["facility_levels"].items()
        if facility_levels.get(fid, 0) < required
    }
    prerequisites_met = not (missing_sectors or missing_levels)
    cost = None if level >= maximum else _level_definition(facility, level + 1)["cost"].copy()
    reason, details = None, {}
    if cost is None:
        reason = "MAX_LEVEL_REACHED"
        details = {"facility_id": facility_id, "level": level, "max_level": maximum}
    elif not prerequisites_met:
        reason = "PREREQUISITE_NOT_MET"
        details = {
            "facility_id": facility_id,
            "missing_cleared_sectors": missing_sectors,
            "missing_facility_levels": missing_levels,
        }
    else:
        for resource_id, required in cost.items():
            available = balances.get(resource_id, 0)
            if available < required:
                details[resource_id] = {
                    "required": required, "available": available, "shortfall": required - available,
                }
        if details:
            reason = "INSUFFICIENT_RESOURCES"
    return {
        "can_upgrade": reason is None,
        "upgrade_block_reason": reason,
        "next_level_cost": cost,
        "prerequisites_met": prerequisites_met,
        "details": details,
    }
