# REST API 接口契约（API_CONTRACT v2.0）— Neon Shatter: Outpost

> **契约共用声明**：本文档中的所有路径、字段 Schema、状态码、错误判定顺序及编号示例（`EX-*`）为**后端单元测试（`backend/tests/test_api.py`）、后端真实 SQLite 冒烟测试（`backend/tests/smoke_test.py`）与前端 API 客户端（`frontend/js/api.js`）的唯一事实来源**。

---

## 1. 通用约定与 Python 3.9 严格解析规则

- **默认 Base URL**：`http://127.0.0.1:8000`
- **响应头要求（全部 `/api/*` 端点）**：
  - `Content-Type: application/json; charset=utf-8`
  - `Cache-Control: no-store`
- **请求体大小上限**：
  - `65536` 字节（64 KB）：超过 `65536` 字节统一返回 `413 PAYLOAD_TOO_LARGE`；恰好等于 `65536` 字节时继续正常解析与校验。
  - 支持精确 `Content-Length` 与 `Transfer-Encoding: chunked` 两种合法传输形式；若传输分帧本身畸形返回 `400 INVALID_JSON`，若合法分帧在流式读取过程中解码字节数超过 `65536` 则立即返回 `413 PAYLOAD_TOO_LARGE`。
- **写接口请求体约定（按传输解码后的原始字节定义）**：
  - **数据类写接口**（`PUT /api/preferences`、`POST /api/missions`）：零字节（或纯空白/非 JSON 对象）返回 `400 INVALID_JSON`；合法空对象 `{}` 进入字段校验返回 `400 VALIDATION_ERROR`。
  - **动作类写接口**（`POST /api/colony/facilities/{facility_id}/upgrade`、`POST /api/colony/reset`）：解码后零字节（含无体、`Content-Length: 0` 或合法零长 chunked）以及 `{}` 均视为有效；纯空白、非合法 JSON 或顶层非对象返回 `400 INVALID_JSON`；JSON 对象含任何未知字段返回 `400 VALIDATION_ERROR`；超过 `65536` 字节返回 `413 PAYLOAD_TOO_LARGE`。
- **Python 3.9 严格 JSON 解析与类型校验规则（继承 V1 安全基线）**：
  - JSON 解析必须通过 `parse_constant` 拒绝非标准字面量 `NaN`、`Infinity`、`-Infinity`（返回 `400 INVALID_JSON`），通过 `object_pairs_hook` 拒绝重复键（返回 `400 INVALID_JSON`），将过深嵌套导致的 `RecursionError` 映射为 `400 INVALID_JSON`，并安全保留超大整数进入字段范围校验返回 `400 VALIDATION_ERROR`。
  - 校验整数（`integer`）必须严格排除布尔值：`isinstance(v, int) and not isinstance(v, bool)`，并直接做上下界比较（**禁止对整数调用 `math.isfinite()`**，防止 Python 3.9 超大整数抛出 `OverflowError`）。
  - 校验浮点数（`number`）必须排除布尔值：若为 `int` 直接做范围比较；若为 `float` 先校验 `math.isfinite(v)`（如 `1e400` 解析为 `inf` 后返回 `400 VALIDATION_ERROR`），再做范围比较。
  - 校验布尔值（`boolean`）必须严格满足 `isinstance(v, bool)`（`0`/`1`/`"true"` 均拒绝）。
  - 所有写接口均**拒绝未知字段与只读字段**（如 `id`、`cleared`、`stars`、`mission_energy`、`played_date`、`created_at`、`updated_at` 等，返回 `400 VALIDATION_ERROR`）。
- **路径参数、查询参数与聚合语义边界**：
  - API 路径不做隐式尾斜杠兼容，也不对路径段做百分号解码放行（如 `/api/health/` 或 `/api/colony/facilities/weapon%5Fcore/upgrade` 返回 `404 NOT_FOUND`）。
  - `/api/colony/facilities/{facility_id}/upgrade` 中 `{facility_id}` 必须为单段合法标识符（仅含 `[a-z0-9_]` 且长度 `1..64`），非法格式或多段路径返回 `404 NOT_FOUND`；格式合法但不在 `catalog.FACILITIES` 中返回 `404 FACILITY_NOT_FOUND`。
  - `GET /api/missions` 仅允许 `limit`（默认 `10`，规范无前导零正整数 `^[1-9][0-9]*$` 且范围 `1..50`，拒绝 `01`）与 `sector_id`（可选，必须存在于 `catalog.SECTORS`）；响应 `total` 为**按 `sector_id` 过滤后、应用 `limit` 截断前的记录总数**。其余所有 API 端点均拒绝任何非空查询参数（返回 `400 INVALID_QUERY`）。
  - 聚合口径：`total_rewards` 对 `mission_energy` 与 `first_clear_rewards` 中的同名资源逐键相加；`colony_resources.total_earned` 包含出击晶能与首通奖励；`stats.total_stars` 为各星域历史最高星级 `best_stars` 之和。
- **写请求错误判定严格顺序**：
  1. 路由匹配与 HTTP 方法（`404 NOT_FOUND` / `405 METHOD_NOT_ALLOWED`）
  2. 请求体大小（`413 PAYLOAD_TOO_LARGE`）
  3. JSON 语法与顶层对象解析（`400 INVALID_JSON`）
  4. 字段类型、范围、未知/只读字段与算术一致性校验（`400 VALIDATION_ERROR`）
  5. 目录资源存在性校验（`404 FACILITY_NOT_FOUND` / `404 SECTOR_NOT_FOUND`）
  6. 业务状态与冲突校验（同层固定优先级）：
     - 设施升级及 `upgrade_block_reason` 固定按：`409 MAX_LEVEL_REACHED` → `409 PREREQUISITE_NOT_MET` → `409 INSUFFICIENT_RESOURCES`；
     - `POST /api/missions` 固定按：`409 DUPLICATE_RUN`（幂等去重优先）→ `403 SECTOR_LOCKED`。
     - 若 SQLite 写锁等待超过 `busy_timeout`（5s），返回 `503 SERVICE_UNAVAILABLE`（`DATABASE_BUSY`）或标准 JSON 错误信封。
- **时间格式与示例约定**：
  - `created_at` / `updated_at` / `timestamp`：ISO-8601 UTC 字符串，秒级精度 `YYYY-MM-DDTHH:MM:SSZ`。
  - `played_date` / `today_date`：服务器本地时区日期 `YYYY-MM-DD`。
  - 下文 `EX-*` 示例中的日期与时间戳为格式示意值，自动化测试应校验格式与不变量而非写死具体日期。

### 1.1 统一错误响应结构
所有 `4xx` / `5xx` 响应必须返回以下信封格式：

```json
{
  "error": {
    "code": "INSUFFICIENT_RESOURCES",
    "message": "Insufficient resources to upgrade facility",
    "details": {
      "energy": {
        "required": 100,
        "available": 4,
        "shortfall": 96
      }
    }
  }
}
```

| HTTP 状态码 | `error.code` | 触发场景 |
| :--- | :--- | :--- |
| `400` | `INVALID_JSON` | 非合法 UTF-8 JSON、`NaN`/`Infinity`、顶层非 JSON 对象、或数据类写接口请求体为空 |
| `400` | `VALIDATION_ERROR` | 必填字段缺失、未知/只读字段、类型错误、数值越界、枚举非法、晶块求和不等、`fever_shattered > shattered_total`、动作类 POST 携带多余字段 |
| `400` | `INVALID_QUERY` | 查询参数非法（`limit` 越界/非正整数、未知 `sector_id`、重复/未知查询键） |
| `403` | `SECTOR_LOCKED` | `POST /api/missions` 提交的星域尚未解锁 |
| `404` | `NOT_FOUND` | 未知 `/api/*` 路径、非法路径参数格式、或不存在/越界的静态文件 |
| `404` | `FACILITY_NOT_FOUND` | `POST /api/colony/facilities/{facility_id}/upgrade` 指定的设施不在目录中 |
| `404` | `SECTOR_NOT_FOUND` | `POST /api/missions` 指定的 `sector_id` 不在目录中 |
| `405` | `METHOD_NOT_ALLOWED` | 已知路径使用了不支持的 HTTP 方法（响应头必须含 `Allow`） |
| `409` | `DUPLICATE_RUN` | `POST /api/missions` 提交了已存在的 `client_run_id` |
| `409` | `MAX_LEVEL_REACHED` | 目标设施已达到 `max_level` |
| `409` | `PREREQUISITE_NOT_MET` | 目标设施升级所需的前置通关星域或前置设施等级尚未满足 |
| `409` | `INSUFFICIENT_RESOURCES` | 目标设施升级所需的任意资源余额不足 |
| `413` | `PAYLOAD_TOO_LARGE` | 请求体超过 `65536` 字节 |
| `500` | `INTERNAL_ERROR` | 未预期服务端内部错误 |

---

## 2. 端点总览

| 方法 | 路径 | 用途 | `Allow` 响应头 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | 健康检查与 SQLite 连通性探测（`schema_version: 2`） | `GET` |
| `GET` | `/api/preferences` | 读取用户偏好设置（V1 兼容） | `GET, PUT` |
| `PUT` | `/api/preferences` | 更新用户偏好设置（局部或全量更新） | `GET, PUT` |
| `GET` | `/api/colony/catalog` | 获取后端权威静态目录（资源、设施逐级费用与效果、星域关卡、晶块、手势、主题） | `GET` |
| `GET` | `/api/colony/state` | 获取完整殖民地动态状态（多资源、全部设施等级与可升级判定、`computed_modifiers`、星域进度、扩展模块与统计总览） | `GET` |
| `POST` | `/api/colony/facilities/{facility_id}/upgrade` | 原子校验前置条件与多资源余额、扣费升级设施并返回最新 `colony_state` | `POST` |
| `POST` | `/api/colony/reset` | 重置殖民地资源、设施、星域进度、扩展模块与出击历史至初始态（保留 `preferences`） | `POST` |
| `POST` | `/api/missions` | 提交星域出击结算（`client_run_id` 防重），权威计算晶能/星级/首通奖励与下一关解锁，返回结算明细与最新 `colony_state` | `GET, POST` |
| `GET` | `/api/missions` | 获取近期出击记录列表（`?limit=10`，可选 `&sector_id=sector_1`） | `GET, POST` |

---

## 3. 核心对象 Schema 规范

### 3.1 `Preferences`（与 V1 保持完全兼容）
| 字段 | 类型 | `PUT` 要求 | 约束 |
| :--- | :--- | :--- | :--- |
| `theme` | `string` | 可选（4 项至少填 1 项） | `cyber_cyan_pink` \| `aurora_violet_blue` \| `lava_amber` |
| `sound_enabled` | `boolean` | 可选 | `true` \| `false` |
| `volume` | `number` | 可选 | `0.0 <= volume <= 1.0` |
| `screen_shake` | `number` | 可选 | `0.0 <= screen_shake <= 1.0` |
| `updated_at` | `string` | 只读 | ISO-8601 UTC 字符串 |

### 3.2 `MissionCreateRequest`（`POST /api/missions` 请求体）
| 字段 | 类型 | 必填 | 约束 |
| :--- | :--- | :---: | :--- |
| `client_run_id` | `string` | 是 | 正则 `^[A-Za-z0-9_-]{8,64}$`；在当前留存出击记录中唯一（重复返回 `409 DUPLICATE_RUN`；`POST /api/colony/reset` 后释放） |
| `sector_id` | `string` | 是 | 正则 `^[a-z0-9_]{1,64}$`；必须存在于 `catalog.SECTORS`（否则 `404 SECTOR_NOT_FOUND`）且处于解锁态（否则 `403 SECTOR_LOCKED`） |
| `theme` | `string` | 是 | `cyber_cyan_pink` \| `aurora_violet_blue` \| `lava_amber` |
| `exit_reason` | `string` | 是 | `completed` \| `retreated` |
| `score` | `integer` | 是 | `0..999999999` |
| `max_combo` | `integer` | 是 | `0..999999` |
| `duration_sec` | `integer` | 是 | `0..3600` |
| `shattered_total` | `integer` | 是 | `0..999999`，且必须等于 `crystals` 全部项之和 |
| `fever_shattered` | `integer` | 是 | `0..999999`，且必须满足 `fever_shattered <= shattered_total` |
| `crystals` | `object` | 是 | 必须且仅包含 `catalog.CRYSTALS` 定义的全部键（首版：`glass_shard`, `prism_block`, `titan_core`, `nova_core`），值均为 `0..999999` 整数 |
| `gestures` | `object` | 是 | 必须且仅包含 `catalog.GESTURES` 定义的全部键（首版：`smash`, `slash`, `shockwave`, `orbital`），值均为 `0..999999` 整数 |

### 3.3 `ColonyState`（由 `GET /api/colony/state` 直接返回，并内嵌于升级/出击/重置响应的 `colony_state`）
| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `colony_level` | `integer` | 当前全部目录设施等级之和（初始 `1`） |
| `max_colony_level` | `integer` | 全部目录设施 `max_level` 之和（首版 `20`） |
| `resources` | `object` | 以 `resource_id` 为键的字典，每项含 `resource_id`、`amount`、`total_earned`、`total_spent`、`updated_at` |
| `facilities` | `array` | 按 `display_order` 排序的设施状态数组，每项含 `facility_id`、`level`、`max_level`、`can_upgrade`、`upgrade_block_reason`（`null` \| `"MAX_LEVEL_REACHED"` \| `"PREREQUISITE_NOT_MET"` \| `"INSUFFICIENT_RESOURCES"`）、`next_level_cost`（满级为 `null`）、`prerequisites_met`、`state`（由 `state_json` 解析的对象）、`updated_at` |
| `computed_modifiers` | `object` | 14 项聚合后战斗与产出修正值（详见 `ARCHITECTURE.md` §4.1） |
| `sectors` | `array` | 按 `order` 排序的星域进度数组，每项含 `sector_id`、`unlocked`、`cleared`、`first_clear_claimed`、`best_energy`、`best_score`、`best_stars`、`clear_count`、`attempt_count`、`updated_at` |
| `modules` | `object` | 以 `module_id` 为键的扩展子系统状态字典（每项含 `schema_version`、`state`、`updated_at`；首版默认 `{}`） |
| `stats` | `object` | 殖民地总览统计：`total_missions`、`total_clears`、`sectors_cleared`、`total_sectors`、`total_stars`、`max_stars`、`total_shattered`、`today_shattered`、`best_score`、`best_combo`、`today_date` |

---

## 4. 核心主流程可执行示例（Happy Paths）

> 以下 `EX-H1` → `EX-P1` → `EX-P2` → `EX-C1` → `EX-C2` → `EX-M1` → `EX-F1` → `EX-M2` → `EX-F2` → `EX-F3` → `EX-F4` → `EX-M3` → `EX-M4` → `EX-R1` 构成一条**连贯、算术自洽的端到端状态演进链**，可直接用于 `test_api.py` 与 `smoke_test.py`。

### `EX-H1`：健康检查（Schema v2）
- **请求**：`GET /api/health`
- **响应**：`200 OK`
```json
{
  "status": "ok",
  "database": "ok",
  "schema_version": 2,
  "timestamp": "2026-12-06T12:00:00Z"
}
```

### `EX-P1`：空库首次读取默认偏好设置
- **请求**：`GET /api/preferences`
- **响应**：`200 OK`
```json
{
  "theme": "cyber_cyan_pink",
  "sound_enabled": true,
  "volume": 0.75,
  "screen_shake": 0.7,
  "updated_at": "2026-12-06T12:00:00Z"
}
```

### `EX-P2`：更新偏好设置
- **请求**：`PUT /api/preferences`
```json
{
  "theme": "aurora_violet_blue",
  "sound_enabled": true,
  "volume": 0.55,
  "screen_shake": 0.4
}
```
- **响应**：`200 OK`
```json
{
  "theme": "aurora_violet_blue",
  "sound_enabled": true,
  "volume": 0.55,
  "screen_shake": 0.4,
  "updated_at": "2026-12-06T12:01:00Z"
}
```

### `EX-C1`：拉取权威殖民地目录
- **请求**：`GET /api/colony/catalog`
- **响应**：`200 OK`（示意节选，实际响应必须包含全部 1 种资源、4 类晶块、4 座设施完整逐级表与 6 个星域完整配置，数值严格与 `ARCHITECTURE.md` §4.1 一致）
```json
{
  "catalog_version": "2.0",
  "themes": [
    "cyber_cyan_pink",
    "aurora_violet_blue",
    "lava_amber"
  ],
  "gestures": [
    "smash",
    "slash",
    "shockwave",
    "orbital"
  ],
  "resources": [
    {
      "id": "energy",
      "name": "晶能",
      "code": "ENG",
      "unit": "⚡",
      "description": "从外星霓虹晶块提纯的高能结晶，是前哨站扩建与科技升级的核心能源。",
      "initial_amount": 0,
      "display_order": 1
    }
  ],
  "crystals": [
    {
      "id": "glass_shard",
      "name": "轻脆晶片",
      "base_hp": 1,
      "base_score": 100,
      "base_energy": 4,
      "radius_min": 18,
      "radius_max": 26,
      "tags": ["fragile", "swarm"],
      "special": null
    },
    {
      "id": "prism_block",
      "name": "棱镜晶块",
      "base_hp": 3,
      "base_score": 260,
      "base_energy": 12,
      "radius_min": 28,
      "radius_max": 36,
      "tags": ["armored", "refractive"],
      "special": null
    },
    {
      "id": "titan_core",
      "name": "重装晶核",
      "base_hp": 6,
      "base_score": 600,
      "base_energy": 32,
      "radius_min": 42,
      "radius_max": 52,
      "tags": ["heavy", "high_yield"],
      "special": null
    },
    {
      "id": "nova_core",
      "name": "连锁爆破核",
      "base_hp": 1,
      "base_score": 350,
      "base_energy": 18,
      "radius_min": 26,
      "radius_max": 32,
      "tags": ["volatile", "chain"],
      "special": {
        "type": "nova_chain",
        "blast_radius": 220,
        "blast_damage": 3,
        "chain_delay_ms": 80
      }
    }
  ],
  "facilities": [
    {
      "id": "weapon_core",
      "name": "武器能源核心",
      "subtitle": "Weapon Core",
      "category": "combat",
      "description": "强化全部手势攻击输出，击穿高硬度矿脉。",
      "initial_level": 1,
      "max_level": 5,
      "display_order": 1,
      "unlock_requirements": {
        "cleared_sectors": [],
        "facility_levels": {}
      },
      "levels": [
        {
          "level": 1,
          "cost": {},
          "effects": {
            "damage_multiplier": 1.0,
            "smash_damage": 3,
            "slash_damage": 1,
            "shockwave_min_damage": 2,
            "shockwave_max_damage": 5
          },
          "summary": "基础火力（重击 3 / 切割 1 / 冲击波 2~5）"
        },
        {
          "level": 2,
          "cost": { "energy": 100 },
          "effects": {
            "damage_multiplier": 1.4,
            "smash_damage": 4,
            "slash_damage": 2,
            "shockwave_min_damage": 3,
            "shockwave_max_damage": 7
          },
          "summary": "火力 x1.4（重击 4 / 切割 2 / 冲击波 3~7）"
        },
        {
          "level": 3,
          "cost": { "energy": 240 },
          "effects": {
            "damage_multiplier": 1.8,
            "smash_damage": 6,
            "slash_damage": 2,
            "shockwave_min_damage": 4,
            "shockwave_max_damage": 9
          },
          "summary": "火力 x1.8（重击 6 / 切割 2 / 冲击波 4~9）"
        },
        {
          "level": 4,
          "cost": { "energy": 480 },
          "effects": {
            "damage_multiplier": 2.4,
            "smash_damage": 8,
            "slash_damage": 3,
            "shockwave_min_damage": 5,
            "shockwave_max_damage": 12
          },
          "summary": "火力 x2.4（重击 8 / 切割 3 / 冲击波 5~12）"
        },
        {
          "level": 5,
          "cost": { "energy": 850 },
          "effects": {
            "damage_multiplier": 3.0,
            "smash_damage": 10,
            "slash_damage": 3,
            "shockwave_min_damage": 7,
            "shockwave_max_damage": 16
          },
          "summary": "满载火力 x3.0（重击 10 / 切割 3 / 冲击波 7~16）"
        }
      ]
    }
  ],
  "sectors": [
    {
      "id": "sector_1",
      "order": 1,
      "name": "浅层碎晶带",
      "subtitle": "Shallow Shard Belt",
      "description": "前哨站外围的浅层霓虹矿带，晶块轻脆易碎，适合建立首批能源储备。",
      "duration_sec": 45,
      "phases": {
        "calm_sec": 12.0,
        "warning_sec": 2.4,
        "surge_sec": 24.6,
        "cooldown_sec": 6.0
      },
      "hp_multiplier": 1.0,
      "energy_multiplier": 1.0,
      "target_energy": 160,
      "star_thresholds": [160, 260, 380],
      "first_clear_rewards": { "energy": 120 },
      "next_sector_id": "sector_2",
      "spawn_weights": {
        "glass_shard": 65,
        "prism_block": 22,
        "titan_core": 5,
        "nova_core": 8
      }
    }
  ]
}
```
> 说明：实际接口中 `facilities` 必须返回完整 4 座（`weapon_core`, `energy_refinery`, `resonance_spire`, `orbital_harvester`），`sectors` 必须返回完整 6 关（`sector_1` ~ `sector_6`）。

### `EX-C2`：读取初始殖民地状态
- **请求**：`GET /api/colony/state`
- **响应**：`200 OK`
```json
{
  "colony_level": 1,
  "max_colony_level": 20,
  "resources": {
    "energy": {
      "resource_id": "energy",
      "amount": 0,
      "total_earned": 0,
      "total_spent": 0,
      "updated_at": "2026-12-06T12:00:00Z"
    }
  },
  "facilities": [
    {
      "facility_id": "weapon_core",
      "level": 1,
      "max_level": 5,
      "can_upgrade": false,
      "upgrade_block_reason": "INSUFFICIENT_RESOURCES",
      "next_level_cost": { "energy": 100 },
      "prerequisites_met": true,
      "state": {},
      "updated_at": "2026-12-06T12:00:00Z"
    },
    {
      "facility_id": "energy_refinery",
      "level": 0,
      "max_level": 5,
      "can_upgrade": false,
      "upgrade_block_reason": "INSUFFICIENT_RESOURCES",
      "next_level_cost": { "energy": 80 },
      "prerequisites_met": true,
      "state": {},
      "updated_at": "2026-12-06T12:00:00Z"
    },
    {
      "facility_id": "resonance_spire",
      "level": 0,
      "max_level": 5,
      "can_upgrade": false,
      "upgrade_block_reason": "INSUFFICIENT_RESOURCES",
      "next_level_cost": { "energy": 90 },
      "prerequisites_met": true,
      "state": {},
      "updated_at": "2026-12-06T12:00:00Z"
    },
    {
      "facility_id": "orbital_harvester",
      "level": 0,
      "max_level": 5,
      "can_upgrade": false,
      "upgrade_block_reason": "PREREQUISITE_NOT_MET",
      "next_level_cost": { "energy": 140 },
      "prerequisites_met": false,
      "state": {},
      "updated_at": "2026-12-06T12:00:00Z"
    }
  ],
  "computed_modifiers": {
    "damage_multiplier": 1.0,
    "smash_damage": 3,
    "slash_damage": 1,
    "shockwave_min_damage": 2,
    "shockwave_max_damage": 5,
    "energy_multiplier": 1.0,
    "combo_window_sec": 2.2,
    "fever_threshold": 12,
    "fever_score_multiplier": 1.25,
    "fever_energy_bonus_rate": 0.0,
    "orbital_enabled": false,
    "orbital_interval_sec": 0.0,
    "orbital_damage": 0,
    "orbital_beams": 0
  },
  "sectors": [
    {
      "sector_id": "sector_1",
      "unlocked": true,
      "cleared": false,
      "first_clear_claimed": false,
      "best_energy": 0,
      "best_score": 0,
      "best_stars": 0,
      "clear_count": 0,
      "attempt_count": 0,
      "updated_at": "2026-12-06T12:00:00Z"
    },
    {
      "sector_id": "sector_2",
      "unlocked": false,
      "cleared": false,
      "first_clear_claimed": false,
      "best_energy": 0,
      "best_score": 0,
      "best_stars": 0,
      "clear_count": 0,
      "attempt_count": 0,
      "updated_at": "2026-12-06T12:00:00Z"
    },
    {
      "sector_id": "sector_3",
      "unlocked": false,
      "cleared": false,
      "first_clear_claimed": false,
      "best_energy": 0,
      "best_score": 0,
      "best_stars": 0,
      "clear_count": 0,
      "attempt_count": 0,
      "updated_at": "2026-12-06T12:00:00Z"
    },
    {
      "sector_id": "sector_4",
      "unlocked": false,
      "cleared": false,
      "first_clear_claimed": false,
      "best_energy": 0,
      "best_score": 0,
      "best_stars": 0,
      "clear_count": 0,
      "attempt_count": 0,
      "updated_at": "2026-12-06T12:00:00Z"
    },
    {
      "sector_id": "sector_5",
      "unlocked": false,
      "cleared": false,
      "first_clear_claimed": false,
      "best_energy": 0,
      "best_score": 0,
      "best_stars": 0,
      "clear_count": 0,
      "attempt_count": 0,
      "updated_at": "2026-12-06T12:00:00Z"
    },
    {
      "sector_id": "sector_6",
      "unlocked": false,
      "cleared": false,
      "first_clear_claimed": false,
      "best_energy": 0,
      "best_score": 0,
      "best_stars": 0,
      "clear_count": 0,
      "attempt_count": 0,
      "updated_at": "2026-12-06T12:00:00Z"
    }
  ],
  "modules": {},
  "stats": {
    "total_missions": 0,
    "total_clears": 0,
    "sectors_cleared": 0,
    "total_sectors": 6,
    "total_stars": 0,
    "max_stars": 18,
    "total_shattered": 0,
    "today_shattered": 0,
    "best_score": 0,
    "best_combo": 0,
    "today_date": "2026-12-06"
  }
}
```

### `EX-M1`：出击 1 — Sector 1 未达标撤退（Zero-Loss Return 100% 带回晶能）
- **请求**：`POST /api/missions`
```json
{
  "client_run_id": "run_s1_retreat_001",
  "sector_id": "sector_1",
  "theme": "cyber_cyan_pink",
  "exit_reason": "retreated",
  "score": 3600,
  "max_combo": 8,
  "duration_sec": 18,
  "shattered_total": 15,
  "fever_shattered": 0,
  "crystals": {
    "glass_shard": 12,
    "prism_block": 3,
    "titan_core": 0,
    "nova_core": 0
  },
  "gestures": {
    "smash": 5,
    "slash": 9,
    "shockwave": 1,
    "orbital": 0
  }
}
```
- **权威计算**：`raw = 12*4 + 3*12 = 84`；`base_energy_earned = 84`；`fever_energy_bonus = 0`；`mission_energy = 84 < 160`（未达标但 100% 入账）。
- **响应**：`201 Created`
```json
{
  "mission": {
    "id": 1,
    "client_run_id": "run_s1_retreat_001",
    "sector_id": "sector_1",
    "theme": "cyber_cyan_pink",
    "exit_reason": "retreated",
    "cleared": false,
    "stars": 0,
    "first_clear_awarded": false,
    "score": 3600,
    "max_combo": 8,
    "duration_sec": 18,
    "shattered_total": 15,
    "fever_shattered": 0,
    "base_energy_earned": 84,
    "fever_energy_bonus": 0,
    "mission_energy": 84,
    "first_clear_rewards": {},
    "total_rewards": { "energy": 84 },
    "crystals": {
      "glass_shard": 12,
      "prism_block": 3,
      "titan_core": 0,
      "nova_core": 0
    },
    "gestures": {
      "smash": 5,
      "slash": 9,
      "shockwave": 1,
      "orbital": 0
    },
    "played_date": "2026-12-06",
    "created_at": "2026-12-06T12:02:00Z"
  },
  "settlement": {
    "target_energy": 160,
    "newly_cleared": false,
    "unlocked_sector_ids": [],
    "new_best_energy": true,
    "new_best_stars": false
  },
  "colony_state": {
    "colony_level": 1,
    "resources": {
      "energy": {
        "resource_id": "energy",
        "amount": 84,
        "total_earned": 84,
        "total_spent": 0,
        "updated_at": "2026-12-06T12:02:00Z"
      }
    }
  }
}
```
> 注：实际响应中的 `colony_state` 必须包含完整 `ColonyState` 全部字段（此时 `energy_refinery.can_upgrade == true`）。

### `EX-F1`：升级晶能熔炉（Lv.0 → Lv.1，消耗 `80` 晶能）
- **请求**：`POST /api/colony/facilities/energy_refinery/upgrade`（空体或 `{}`）
- **响应**：`200 OK`
```json
{
  "facility_id": "energy_refinery",
  "previous_level": 0,
  "new_level": 1,
  "spent": { "energy": 80 },
  "colony_state": {
    "colony_level": 2,
    "resources": {
      "energy": {
        "resource_id": "energy",
        "amount": 4,
        "total_earned": 84,
        "total_spent": 80,
        "updated_at": "2026-12-06T12:03:00Z"
      }
    },
    "computed_modifiers": {
      "energy_multiplier": 1.2
    }
  }
}
```
> 注：实际响应中的 `colony_state` 含完整 `ColonyState` 对象。

### `EX-M2`：出击 2 — Sector 1 首次通关（3★ + 熔炉 1.2x 加成 + 首通奖励 120 + 解锁 Sector 2 与轨道阵列前置）
- **请求**：`POST /api/missions`
```json
{
  "client_run_id": "run_s1_clear_002",
  "sector_id": "sector_1",
  "theme": "aurora_violet_blue",
  "exit_reason": "completed",
  "score": 18400,
  "max_combo": 24,
  "duration_sec": 45,
  "shattered_total": 40,
  "fever_shattered": 12,
  "crystals": {
    "glass_shard": 26,
    "prism_block": 9,
    "titan_core": 2,
    "nova_core": 3
  },
  "gestures": {
    "smash": 12,
    "slash": 22,
    "shockwave": 3,
    "orbital": 0
  }
}
```
- **权威计算**：`raw = 26*4 + 9*12 + 2*32 + 3*18 = 330`；`base_energy_earned = (330 * 100 * 120) // 10000 = 396`；`fever_energy_bonus = 0`；`mission_energy = 396 >= 380` → `3★`；首次通关额外发放 `{"energy": 120}`，合计入账 `516`，余额 `4 + 516 = 520`，解锁 `sector_2`。
- **响应**：`201 Created`（关键字段不变量）：
  - `mission.id == 2`、`mission.cleared == true`、`mission.stars == 3`、`mission.first_clear_awarded == true`
  - `mission.base_energy_earned == 396`、`mission.fever_energy_bonus == 0`、`mission.mission_energy == 396`
  - `mission.first_clear_rewards == {"energy": 120}`、`mission.total_rewards == {"energy": 516}`
  - `settlement == {"target_energy": 160, "newly_cleared": true, "unlocked_sector_ids": ["sector_2"], "new_best_energy": true, "new_best_stars": true}`
  - `colony_state.resources.energy == {"amount": 520, "total_earned": 600, "total_spent": 80, ...}`
  - `colony_state.sectors[1]`（`sector_2`）的 `unlocked == true`
  - `colony_state.facilities` 中 `orbital_harvester` 的 `prerequisites_met == true` 且 `can_upgrade == true`

### `EX-F2` / `EX-F3` / `EX-F4`：依次升级轨道采集阵列、武器核心与共振放大塔
1. **`EX-F2`**：`POST /api/colony/facilities/orbital_harvester/upgrade`（Lv.0 → Lv.1，消耗 `140`）→ `200 OK`
   - 余额 `520 → 380`；`colony_level == 3`；`computed_modifiers.orbital_enabled == true`、`orbital_interval_sec == 4.5`、`orbital_damage == 2`、`orbital_beams == 1`。
2. **`EX-F3`**：`POST /api/colony/facilities/weapon_core/upgrade`（Lv.1 → Lv.2，消耗 `100`）→ `200 OK`
   - 余额 `380 → 280`；`colony_level == 4`；`computed_modifiers.damage_multiplier == 1.4`、`smash_damage == 4`、`slash_damage == 2`。
3. **`EX-F4`**：`POST /api/colony/facilities/resonance_spire/upgrade`（Lv.0 → Lv.1，消耗 `90`）→ `200 OK`
   - 余额 `280 → 190`；`colony_level == 5`；`computed_modifiers.combo_window_sec == 2.5`、`fever_score_multiplier == 1.4`、`fever_energy_bonus_rate == 0.08`。

### `EX-M3`：出击 3 — Sector 1 重复通关（验证首通奖励不重复 + Fever 共振加成生效 + 轨道激光计数）
- **请求**：`POST /api/missions`
```json
{
  "client_run_id": "run_s1_replay_003",
  "sector_id": "sector_1",
  "theme": "lava_amber",
  "exit_reason": "completed",
  "score": 16200,
  "max_combo": 28,
  "duration_sec": 45,
  "shattered_total": 40,
  "fever_shattered": 20,
  "crystals": {
    "glass_shard": 30,
    "prism_block": 5,
    "titan_core": 2,
    "nova_core": 3
  },
  "gestures": {
    "smash": 10,
    "slash": 20,
    "shockwave": 2,
    "orbital": 8
  }
}
```
- **权威计算**：`raw = 30*4 + 5*12 + 2*32 + 3*18 = 298`；`base_energy_earned = (298 * 100 * 120) // 10000 = 357`；`fever_energy_bonus = (357 * 20 * 8) // (40 * 100) = 14`；`mission_energy = 371`（2★）。
- **响应**：`201 Created`（关键不变量）：
  - `mission.stars == 2`、`mission.cleared == true`、`mission.first_clear_awarded == false`
  - `mission.first_clear_rewards == {}`、`mission.total_rewards == {"energy": 371}`
  - `settlement == {"target_energy": 160, "newly_cleared": false, "unlocked_sector_ids": [], "new_best_energy": false, "new_best_stars": false}`
  - `colony_state.resources.energy == {"amount": 561, "total_earned": 971, "total_spent": 410, ...}`
  - `sector_1` 的 `best_energy == 396`、`best_stars == 3`、`clear_count == 2`、`attempt_count == 3`。
  - `colony_state.stats`: `total_missions == 3`、`total_clears == 2`、`sectors_cleared == 1`、`total_stars == 3`、`total_shattered == 95`、`best_score == 18400`、`best_combo == 28`。

### `EX-M4`：查询近期出击记录（支持 `sector_id` 过滤）
- **请求**：`GET /api/missions?limit=10&sector_id=sector_1`
- **响应**：`200 OK`
```json
{
  "items": [
    { "id": 3, "client_run_id": "run_s1_replay_003", "sector_id": "sector_1", "mission_energy": 371, "stars": 2 },
    { "id": 2, "client_run_id": "run_s1_clear_002", "sector_id": "sector_1", "mission_energy": 396, "stars": 3 },
    { "id": 1, "client_run_id": "run_s1_retreat_001", "sector_id": "sector_1", "mission_energy": 84, "stars": 0 }
  ],
  "total": 3,
  "limit": 10,
  "sector_id": "sector_1"
}
```
> 注：每条记录含完整 `Mission` 对象；省略 `sector_id` 时响应中 `"sector_id": null`。排序为 `(created_at DESC, id DESC)`。

### `EX-R1`：重置殖民地存档（保留用户偏好设置）
- **请求**：`POST /api/colony/reset`（空体或 `{}`）
- **响应**：`200 OK`
```json
{
  "reset": true,
  "deleted_missions": 3,
  "colony_state": {
    "colony_level": 1,
    "max_colony_level": 20,
    "resources": {
      "energy": {
        "resource_id": "energy",
        "amount": 0,
        "total_earned": 0,
        "total_spent": 0,
        "updated_at": "2026-12-06T12:10:00Z"
      }
    }
  }
}
```
- **重置后不变量**：
  - `colony_state` 完全恢复至 `EX-C2` 初始状态（`weapon_core: Lv.1`，其余 3 座设施 `Lv.0`，仅 `sector_1` 解锁，`modules: {}`）。
  - `GET /api/missions` 返回 `items: [], total: 0`。
  - `GET /api/preferences` 仍完整保留 `EX-P2` 设置（`theme: "aurora_violet_blue"`, `volume: 0.55`, `screen_shake: 0.4`）。

---

## 5. 关键失败与边界场景示例（Failure & Edge Cases）

### `EX-E1`：非法 JSON / 非标准字面量（`400 INVALID_JSON`）
- **请求**：`POST /api/missions`，body 为 `{bad json` 或 `{"score": NaN}` 或 `{"score": Infinity}` 或空体。
- **响应**：`400 Bad Request`，`error.code == "INVALID_JSON"`。

### `EX-E2`：偏好设置校验失败（`400 VALIDATION_ERROR`）
- **请求**：`PUT /api/preferences` 传入 `{"theme": "neon_invalid", "sound_enabled": 1, "volume": 1.5}`，或传入空对象 `{}`，或传入未知字段 `{"foo": "bar"}` / 只读字段 `{"updated_at": "2026-01-01T00:00:00Z"}`。
- **响应**：`400 Bad Request`，`error.code == "VALIDATION_ERROR"`，`error.details` 列出各非法字段原因。

### `EX-E3`：出击结算字段校验与算术一致性失败（`400 VALIDATION_ERROR`）
- **请求**：`POST /api/missions`
```json
{
  "client_run_id": "run_bad_payload_001",
  "sector_id": "sector_1",
  "theme": "cyber_cyan_pink",
  "exit_reason": "completed",
  "score": 1000,
  "max_combo": 5,
  "duration_sec": 30,
  "shattered_total": 10,
  "fever_shattered": 12,
  "crystals": {
    "glass_shard": 5,
    "prism_block": 2,
    "titan_core": 1,
    "nova_core": 0
  },
  "gestures": {
    "smash": 3,
    "slash": 4,
    "shockwave": 1,
    "orbital": 0
  }
}
```
- **响应**：`400 Bad Request`
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": {
      "shattered_total": "must equal the sum of crystals (8)",
      "fever_shattered": "must be less than or equal to shattered_total"
    }
  }
}
```
> 补充：在 `POST /api/missions` 中传入 `mission_energy`、`cleared`、`stars`、`id`、`created_at` 等只读/后端计算字段，同样返回 `400 VALIDATION_ERROR`。

### `EX-E4`：重复提交相同 `client_run_id`（`409 DUPLICATE_RUN`）
- **前提**：`run_s1_retreat_001` 已存在。
- **请求**：再次发送相同 `client_run_id` 的合法 `POST /api/missions`。
- **响应**：`409 Conflict`
```json
{
  "error": {
    "code": "DUPLICATE_RUN",
    "message": "Mission with this client_run_id already exists",
    "details": {
      "client_run_id": "run_s1_retreat_001"
    }
  }
}
```
- **不变量**：不得重复入账晶能、不得增加 `attempt_count` 或 `clear_count`。

### `EX-E5`：提交未解锁星域（`403 SECTOR_LOCKED`）
- **前提**：`sector_2` 尚未解锁。
- **请求**：合法 `POST /api/missions` 但 `sector_id: "sector_2"`。
- **响应**：`403 Forbidden`
```json
{
  "error": {
    "code": "SECTOR_LOCKED",
    "message": "Sector sector_2 is locked",
    "details": {
      "sector_id": "sector_2"
    }
  }
}
```

### `EX-E6`：未知星域 / 未知设施 / 未知路径（`404`）
- **场景 A**：`POST /api/missions` 且 `sector_id: "sector_99"`（其余字段合法）→ `404 Not Found`，`error.code == "SECTOR_NOT_FOUND"`。
- **场景 B**：`POST /api/colony/facilities/warp_drive/upgrade` → `404 Not Found`，`error.code == "FACILITY_NOT_FOUND"`。
- **场景 C**：`GET /api/unknown` 或 `POST /api/colony/facilities/bad/extra/upgrade` → `404 Not Found`，`error.code == "NOT_FOUND"`。

### `EX-E7`：设施升级前置条件未满足（`409 PREREQUISITE_NOT_MET`）
- **前提**：`sector_1` 尚未通关（即使晶能余额充足）。
- **请求**：`POST /api/colony/facilities/orbital_harvester/upgrade`
- **响应**：`409 Conflict`
```json
{
  "error": {
    "code": "PREREQUISITE_NOT_MET",
    "message": "Upgrade prerequisites are not met for orbital_harvester",
    "details": {
      "facility_id": "orbital_harvester",
      "missing_cleared_sectors": ["sector_1"],
      "missing_facility_levels": {}
    }
  }
}
```

### `EX-E8`：设施升级资源余额不足（`409 INSUFFICIENT_RESOURCES`）
- **前提**：当前晶能余额为 `4`，尝试升级 `weapon_core`（Lv.1 → Lv.2 需 `100`）。
- **请求**：`POST /api/colony/facilities/weapon_core/upgrade`
- **响应**：`409 Conflict`
```json
{
  "error": {
    "code": "INSUFFICIENT_RESOURCES",
    "message": "Insufficient resources to upgrade weapon_core",
    "details": {
      "energy": {
        "required": 100,
        "available": 4,
        "shortfall": 96
      }
    }
  }
}
```

### `EX-E9`：设施已达满级（`409 MAX_LEVEL_REACHED`）
- **前提**：`energy_refinery` 已升至 `Lv.5`（`max_level == 5`）。
- **请求**：`POST /api/colony/facilities/energy_refinery/upgrade`
- **响应**：`409 Conflict`
```json
{
  "error": {
    "code": "MAX_LEVEL_REACHED",
    "message": "Facility energy_refinery has already reached max level",
    "details": {
      "facility_id": "energy_refinery",
      "level": 5,
      "max_level": 5
    }
  }
}
```

### `EX-E10`：不支持的方法（`405`）与非法查询参数（`400 INVALID_QUERY`）
- **方法不允许**：
  - `DELETE /api/colony/state` → `405 METHOD_NOT_ALLOWED`，响应头 `Allow: GET`
  - `GET /api/colony/reset` → `405 METHOD_NOT_ALLOWED`，响应头 `Allow: POST`
  - `PUT /api/missions` → `405 METHOD_NOT_ALLOWED`，响应头 `Allow: GET, POST`
- **非法查询**：
  - `GET /api/missions?limit=0`、`GET /api/missions?limit=51`、`GET /api/missions?limit=abc`、`GET /api/missions?sector_id=sector_99`、`GET /api/missions?foo=1` → `400 INVALID_QUERY`。

### `EX-E11`：超大请求体（`413`）与动作类 POST 多余字段（`400`）
- 任一**已匹配合法路由与方法**的 `POST`/`PUT` 请求体 `> 65536` 字节 → `413 PAYLOAD_TOO_LARGE`（未匹配路由或方法不允许仍按总顺序优先返回 `404`/`405`）。
- `POST /api/colony/reset` 或 `POST /api/colony/facilities/weapon_core/upgrade` 传入 `{"force": true}` → `400 VALIDATION_ERROR`。
