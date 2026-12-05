# REST API 接口契约（API_CONTRACT）— Neon Shatter（霓虹碎晶狂潮）

> **契约共用声明**：本文档中的所有请求路径、字段类型、状态码及编号示例（`EX-*`）为**后端单元测试（`backend/tests/test_api.py`）、后端真实 SQLite 冒烟测试（`backend/tests/smoke_test.py`）与前端 API 客户端（`frontend/js/api.js`）的唯一事实来源**。

---

## 1. 通用约定

- **默认 Base URL**：`http://127.0.0.1:8000`
- **响应头要求（全部 `/api/*` 端点）**：
  - `Content-Type: application/json; charset=utf-8`
  - `Cache-Control: no-store`
- **请求体要求（`POST` / `PUT`）**：
  - UTF-8 编码的 JSON 对象（顶层必须为 `{...}`，不可为数组、字符串或空体）。
  - 请求体大小上限 `65536` 字节（64 KB）：超过 `65536` 字节统一返回 `413 PAYLOAD_TOO_LARGE`（附带标准错误 JSON）；恰好等于 `65536` 字节时继续正常解析与校验。
- **Python 3.9 严格解析与类型校验规则**：
  - JSON 解析必须使用 `parse_constant` 拒绝非标准字面量 `NaN`、`Infinity`、`-Infinity`（返回 `400 INVALID_JSON`）。
  - 校验整数（`integer`）时必须排除布尔值：`isinstance(v, int) and not isinstance(v, bool)`，并直接做上下界范围比较（禁止对超大整数调用 `math.isfinite()`，避免 Python 3.9 抛出 `OverflowError`）。
  - 校验数值（`number`）时必须排除布尔值：若为 `int` 直接做范围比较；若为 `float` 先校验 `math.isfinite(v)`（如合法 JSON 数字 `1e400` 解析为非有限浮点数后返回 `400 VALIDATION_ERROR`），再做范围比较。
  - 校验布尔值（`boolean`）时必须严格为 `isinstance(v, bool)`（`0`/`1`/`"true"` 均视为非法）。
  - 所有写接口均**拒绝未知字段与只读字段**（如请求体中传入 `id`、`played_date`、`created_at`、`updated_at` 或未定义字段，均返回 `400 VALIDATION_ERROR`）。
- **路径参数、查询参数与错误判定顺序**：
  - 路径中的 `{id}` 必须为无符号十进制正整数且在 SQLite 64 位有符号整数范围 `1..9223372036854775807` 内，越界或格式非法返回 `404 NOT_FOUND`。
  - `GET /api/sessions` 省略 `limit` 时默认 `10`；`limit` 为空值、重复出现、非 `1..50` 正整数，或携带任何未知查询参数时均返回 `400 INVALID_QUERY`。响应中的 `total` 表示应用 `limit` 之前的当前留存局次总数。
  - 写请求错误判定严格遵循顺序：**路由匹配与 HTTP 方法（`404`/`405`）→ 请求体大小（`413`）→ JSON 语法解析（`400 INVALID_JSON`）→ 字段类型/范围/只读/未知字段与一致性校验（`400 VALIDATION_ERROR`）→ 资源存在性与唯一冲突（`404 SESSION_NOT_FOUND` / `409 DUPLICATE_SESSION`）**。
- **时间格式与示例约定**：
  - `created_at` / `updated_at`：ISO-8601 UTC 字符串，秒级精度 `YYYY-MM-DDTHH:MM:SSZ`（同一秒内更新允许 `updated_at == created_at`，只需满足 `updated_at >= created_at`）。
  - `played_date` / `today_date`：服务器本机时区日期，格式 `YYYY-MM-DD`。
  - 下文 `EX-*` 示例中的具体日期与时间戳均为**格式示意值**，自动化测试应校验格式与不变量而非写死日期字面量。

### 1.1 统一错误响应格式
所有 `4xx` / `5xx` 响应必须返回以下结构：

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request payload",
    "details": {
      "volume": "must be a number between 0.0 and 1.0"
    }
  }
}
```

| HTTP 状态码 | `error.code` | 触发场景 |
| :--- | :--- | :--- |
| `400` | `INVALID_JSON` | 请求体为空、非合法 UTF-8 JSON、或顶层非 JSON 对象 |
| `400` | `VALIDATION_ERROR` | 必填字段缺失、未知字段、类型错误、数值越界、枚举值非法、晶块计数之和不等于 `shattered_total` |
| `400` | `INVALID_QUERY` | 查询参数非法（如 `limit` 非正整数或超出 `1..50`） |
| `404` | `NOT_FOUND` | 未知 `/api/*` 路径，或路径中 `session_id` 非正整数格式 |
| `404` | `SESSION_NOT_FOUND` | 指定的 `session_id` 在数据库中不存在 |
| `405` | `METHOD_NOT_ALLOWED` | 已知路径使用了不支持的 HTTP 方法（响应头必须包含 `Allow`） |
| `409` | `DUPLICATE_SESSION` | `POST /api/sessions` 提交了已存在的 `client_session_id` |
| `413` | `PAYLOAD_TOO_LARGE` | 请求体超过 `65536` 字节 |
| `500` | `INTERNAL_ERROR` | 未预期服务端内部错误 |

---

## 2. 端点总览

| 方法 | 路径 | 用途 | 允许方法（用于 `Allow` 头） |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | 健康检查与 SQLite 连通性探测 | `GET` |
| `GET` | `/api/preferences` | 读取用户偏好设置 | `GET, PUT` |
| `PUT` | `/api/preferences` | 更新用户偏好设置（支持局部/全量字段更新） | `GET, PUT` |
| `POST` | `/api/sessions` | 创建游玩局次战绩（按 `client_session_id` 防重） | `GET, POST, DELETE` |
| `GET` | `/api/sessions` | 获取近期游玩局次列表（`?limit=10`，范围 `1..50`） | `GET, POST, DELETE` |
| `DELETE` | `/api/sessions` | 清空全部游玩历史记录（保留偏好设置） | `GET, POST, DELETE` |
| `GET` | `/api/sessions/{id}` | 获取单局战绩详情 | `GET, PUT` |
| `PUT` | `/api/sessions/{id}` | 更新已有局次最新战绩快照 | `GET, PUT` |
| `GET` | `/api/stats/summary` | 获取个人纪录与历史/今日总览统计 | `GET` |

---

## 3. 字段 Schema 与校验规范

### 3.1 `Preferences` 对象
| 字段 | 类型 | 必填（`PUT`） | 取值范围 / 约束 |
| :--- | :--- | :--- | :--- |
| `theme` | `string` | 可选（至少提供 1 个字段） | 枚举：`cyber_cyan_pink` \| `aurora_violet_blue` \| `lava_amber` |
| `sound_enabled` | `boolean` | 可选 | `true` 或 `false` |
| `volume` | `number` | 可选 | `0.0 <= volume <= 1.0` |
| `screen_shake` | `number` | 可选 | `0.0 <= screen_shake <= 1.0` |
| `updated_at` | `string` | 只读（响应返回） | ISO-8601 UTC 字符串 |

- `PUT /api/preferences` 规则：
  - 请求体至少包含上述 4 个可写字段中的 1 个；空对象 `{}` 返回 `400 VALIDATION_ERROR`。
  - 未传入的可写字段保持数据库原值不变。

### 3.2 `Session` 对象
| 字段 | 类型 | `POST` | `PUT` | 取值范围 / 约束 |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `integer` | 只读 | 只读 | 数据库自增主键（`>= 1`） |
| `client_session_id` | `string` | **必填** | 可选 | 仅允许 `[A-Za-z0-9_-]`，长度 `8..64`；`POST` 在**当前保留的记录中唯一**（重复返回 `409`，`DELETE /api/sessions` 清空历史后约束释放）；`PUT` 整体替换可写快照，若传入 `client_session_id` 则必须等于该记录原有值，否则 `400` |
| `theme` | `string` | **必填** | **必填** | 枚举：`cyber_cyan_pink` \| `aurora_violet_blue` \| `lava_amber` |
| `max_wave` | `integer` | **必填** | **必填** | `1 <= max_wave <= 9999` |
| `score` | `integer` | **必填** | **必填** | `0 <= score <= 999999999` |
| `max_combo` | `integer` | **必填** | **必填** | `0 <= max_combo <= 999999` |
| `duration_sec` | `integer` | **必填** | **必填** | `0 <= duration_sec <= 86400` |
| `shattered_total` | `integer` | **必填** | **必填** | `0 <= shattered_total <= 999999`，且必须等于 `crystals` 四项之和 |
| `crystals` | `object` | **必填** | **必填** | 必须且仅包含 `glass_shard`、`prism_block`、`titan_core`、`nova_core`，均为 `0..999999` 的整数 |
| `gestures` | `object` | **必填** | **必填** | 必须且仅包含 `smash`、`slash`、`shockwave`，均为 `0..999999` 的整数 |
| `played_date` | `string` | 只读 | 只读 | `YYYY-MM-DD`（创建时按服务器本地日期写入，`PUT` 保持不变） |
| `created_at` | `string` | 只读 | 只读 | ISO-8601 UTC 字符串（`PUT` 保持不变） |
| `updated_at` | `string` | 只读 | 只读 | ISO-8601 UTC 字符串（每次更新刷新） |

### 3.3 `StatsSummary` 对象（`GET /api/stats/summary` 响应）
| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `total_sessions` | `integer` | 累计局次数量（空库为 `0`） |
| `total_shattered` | `integer` | 历史累计击碎晶块总数 |
| `today_shattered` | `integer` | 今日（`played_date == today_date`）累计击碎晶块总数 |
| `total_duration_sec` | `integer` | 累计游玩时长（秒） |
| `best_score` | `integer` | 历史单局最高分 |
| `best_combo` | `integer` | 历史单局最高连击 |
| `best_wave` | `integer` | 历史单局最高波次（空库为 `0`） |
| `crystals` | `object` | `{glass_shard, prism_block, titan_core, nova_core}` 累计总和 |
| `gestures` | `object` | `{smash, slash, shockwave}` 累计总和 |
| `today_date` | `string` | 服务器当前本地日期 `YYYY-MM-DD` |

---

## 4. 核心主流程可执行示例（Happy Paths）

### `EX-H1`：健康检查
- **请求**：`GET /api/health`
- **响应**：`200 OK`
```json
{
  "status": "ok",
  "database": "ok",
  "schema_version": 1,
  "timestamp": "2026-12-05T19:30:00Z"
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
  "updated_at": "2026-12-05T19:30:00Z"
}
```

### `EX-P2`：更新偏好设置（切换配色并调整音量/屏震）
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
  "updated_at": "2026-12-05T19:31:00Z"
}
```

### `EX-S1`：创建第 1 局游玩战绩（种子数据 1）
- **请求**：`POST /api/sessions`
```json
{
  "client_session_id": "sess_seed_wave3_001",
  "theme": "cyber_cyan_pink",
  "max_wave": 3,
  "score": 18400,
  "max_combo": 24,
  "duration_sec": 115,
  "shattered_total": 48,
  "crystals": {
    "glass_shard": 32,
    "prism_block": 10,
    "titan_core": 3,
    "nova_core": 3
  },
  "gestures": {
    "smash": 14,
    "slash": 26,
    "shockwave": 4
  }
}
```
- **响应**：`201 Created`
```json
{
  "id": 1,
  "client_session_id": "sess_seed_wave3_001",
  "theme": "cyber_cyan_pink",
  "max_wave": 3,
  "score": 18400,
  "max_combo": 24,
  "duration_sec": 115,
  "shattered_total": 48,
  "crystals": {
    "glass_shard": 32,
    "prism_block": 10,
    "titan_core": 3,
    "nova_core": 3
  },
  "gestures": {
    "smash": 14,
    "slash": 26,
    "shockwave": 4
  },
  "played_date": "2026-12-05",
  "created_at": "2026-12-05T19:32:00Z",
  "updated_at": "2026-12-05T19:32:00Z"
}
```

### `EX-S2`：更新第 1 局推进到 Wave 4 后的战绩快照
- **请求**：`PUT /api/sessions/1`
```json
{
  "client_session_id": "sess_seed_wave3_001",
  "theme": "aurora_violet_blue",
  "max_wave": 4,
  "score": 26800,
  "max_combo": 31,
  "duration_sec": 150,
  "shattered_total": 67,
  "crystals": {
    "glass_shard": 44,
    "prism_block": 14,
    "titan_core": 5,
    "nova_core": 4
  },
  "gestures": {
    "smash": 20,
    "slash": 36,
    "shockwave": 6
  }
}
```
- **响应**：`200 OK`（返回更新后的完整 `Session` 对象，`id`、`client_session_id`、`played_date`、`created_at` 保持不变，`updated_at` 刷新且满足 `updated_at >= created_at`）。

### `EX-S3`：创建第 2 局游玩战绩（种子数据 2）
- **请求**：`POST /api/sessions`
```json
{
  "client_session_id": "sess_seed_wave5_002",
  "theme": "lava_amber",
  "max_wave": 5,
  "score": 48600,
  "max_combo": 42,
  "duration_sec": 160,
  "shattered_total": 77,
  "crystals": {
    "glass_shard": 50,
    "prism_block": 16,
    "titan_core": 6,
    "nova_core": 5
  },
  "gestures": {
    "smash": 24,
    "slash": 41,
    "shockwave": 8
  }
}
```
- **响应**：`201 Created`（返回 `id: 2` 的完整 `Session` 对象）。

### `EX-S4`：获取近期游玩局次列表（在 `EX-S1` → `EX-S2` → `EX-S3` 之后）
- **请求**：`GET /api/sessions?limit=10`
- **响应**：`200 OK`
```json
{
  "items": [
    {
      "id": 2,
      "client_session_id": "sess_seed_wave5_002",
      "theme": "lava_amber",
      "max_wave": 5,
      "score": 48600,
      "max_combo": 42,
      "duration_sec": 160,
      "shattered_total": 77,
      "crystals": {
        "glass_shard": 50,
        "prism_block": 16,
        "titan_core": 6,
        "nova_core": 5
      },
      "gestures": {
        "smash": 24,
        "slash": 41,
        "shockwave": 8
      },
      "played_date": "2026-12-05",
      "created_at": "2026-12-05T19:33:00Z",
      "updated_at": "2026-12-05T19:33:00Z"
    },
    {
      "id": 1,
      "client_session_id": "sess_seed_wave3_001",
      "theme": "aurora_violet_blue",
      "max_wave": 4,
      "score": 26800,
      "max_combo": 31,
      "duration_sec": 150,
      "shattered_total": 67,
      "crystals": {
        "glass_shard": 44,
        "prism_block": 14,
        "titan_core": 5,
        "nova_core": 4
      },
      "gestures": {
        "smash": 20,
        "slash": 36,
        "shockwave": 6
      },
      "played_date": "2026-12-05",
      "created_at": "2026-12-05T19:32:00Z",
      "updated_at": "2026-12-05T19:32:30Z"
    }
  ],
  "total": 2,
  "limit": 10
}
```
> 注：同时支持 `GET /api/sessions/1` 返回 `id: 1` 的单条 `Session` 对象（`200 OK`）。

### `EX-S5`：获取个人纪录与总览统计（在 `EX-S1` → `EX-S2` → `EX-S3` 之后）
- **请求**：`GET /api/stats/summary`
- **响应**：`200 OK`
```json
{
  "total_sessions": 2,
  "total_shattered": 144,
  "today_shattered": 144,
  "total_duration_sec": 310,
  "best_score": 48600,
  "best_combo": 42,
  "best_wave": 5,
  "crystals": {
    "glass_shard": 94,
    "prism_block": 30,
    "titan_core": 11,
    "nova_core": 9
  },
  "gestures": {
    "smash": 44,
    "slash": 77,
    "shockwave": 14
  },
  "today_date": "2026-12-05"
}
```

### `EX-S6`：清空历史记录（不影响偏好设置）
- **请求**：`DELETE /api/sessions`
- **响应**：`200 OK`
```json
{
  "deleted_count": 2
}
```
- **后续不变量验证**：
  - `GET /api/stats/summary` → `total_sessions: 0`、`total_shattered: 0`、`today_shattered: 0`、`best_score: 0`、`best_combo: 0`、`best_wave: 0`。
  - `GET /api/sessions?limit=10` → `items: []`、`total: 0`、`limit: 10`。
  - `GET /api/preferences` → 仍保留 `EX-P2` 的 `theme: "aurora_violet_blue"`、`volume: 0.55`、`screen_shake: 0.4`。

---

## 5. 关键失败与边界场景示例（Failure & Edge Cases）

### `EX-E1`：非法 JSON 请求体（`400 INVALID_JSON`）
- **请求**：`POST /api/sessions`，原始 body 为 `{bad json`
- **响应**：`400 Bad Request`
```json
{
  "error": {
    "code": "INVALID_JSON",
    "message": "Request body must be a valid JSON object",
    "details": {}
  }
}
```

### `EX-E2`：偏好设置越界 / 类型非法 / 未知字段（`400 VALIDATION_ERROR`）
- **请求**：`PUT /api/preferences`
```json
{
  "theme": "neon_invalid",
  "sound_enabled": 1,
  "volume": 1.5
}
```
- **响应**：`400 Bad Request`
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": {
      "theme": "must be one of: cyber_cyan_pink, aurora_violet_blue, lava_amber",
      "sound_enabled": "must be a boolean",
      "volume": "must be a number between 0.0 and 1.0"
    }
  }
}
```
> 补充：`PUT /api/preferences` 传入空对象 `{}` 或包含未知字段（如 `{"foo": "bar"}`）同样返回 `400 VALIDATION_ERROR`。

### `EX-E3`：局次字段缺失、越界或晶块总数不一致（`400 VALIDATION_ERROR`）
- **请求**：`POST /api/sessions`
```json
{
  "client_session_id": "sess_invalid_sum_001",
  "theme": "cyber_cyan_pink",
  "max_wave": 0,
  "score": 1000,
  "max_combo": 5,
  "duration_sec": 30,
  "shattered_total": 10,
  "crystals": {
    "glass_shard": 5,
    "prism_block": 2,
    "titan_core": 1,
    "nova_core": 0
  },
  "gestures": {
    "smash": 3,
    "slash": 4,
    "shockwave": 1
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
      "max_wave": "must be an integer between 1 and 9999",
      "shattered_total": "must equal the sum of crystals (8)"
    }
  }
}
```

### `EX-E4`：重复提交相同 `client_session_id`（`409 DUPLICATE_SESSION`）
- **前提**：`EX-S1`（`sess_seed_wave3_001`）已存在。
- **请求**：再次发送与 `EX-S1` 相同 `client_session_id` 的 `POST /api/sessions`。
- **响应**：`409 Conflict`
```json
{
  "error": {
    "code": "DUPLICATE_SESSION",
    "message": "Session with this client_session_id already exists",
    "details": {
      "client_session_id": "sess_seed_wave3_001"
    }
  }
}
```

### `EX-E5`：资源不存在与未知 API 路径（`404`）
- **场景 A**：`GET /api/sessions/99999` 或 `PUT /api/sessions/99999`（带合法 body）
  - **响应**：`404 Not Found`
  ```json
  {
    "error": {
      "code": "SESSION_NOT_FOUND",
      "message": "Session 99999 not found",
      "details": {}
    }
  }
  ```
- **场景 B**：`GET /api/unknown`
  - **响应**：`404 Not Found`
  ```json
  {
    "error": {
      "code": "NOT_FOUND",
      "message": "API endpoint not found",
      "details": {}
    }
  }
  ```

### `EX-E6`：不支持的 HTTP 方法（`405 METHOD_NOT_ALLOWED`）
- **请求**：`DELETE /api/preferences`（或 `POST /api/health`）
- **响应**：`405 Method Not Allowed`
  - 响应头包含：`Allow: GET, PUT`（对于 `/api/health` 为 `Allow: GET`）
```json
{
  "error": {
    "code": "METHOD_NOT_ALLOWED",
    "message": "Method DELETE is not allowed for /api/preferences",
    "details": {}
  }
}
```

### `EX-E7`：非法查询参数（`400 INVALID_QUERY`）
- **请求**：`GET /api/sessions?limit=0`（或 `GET /api/sessions?limit=abc`、`GET /api/sessions?limit=100`）
- **响应**：`400 Bad Request`
```json
{
  "error": {
    "code": "INVALID_QUERY",
    "message": "Invalid query parameter",
    "details": {
      "limit": "must be an integer between 1 and 50"
    }
  }
}
```
