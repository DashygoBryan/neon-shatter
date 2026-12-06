# 系统架构设计（ARCHITECTURE v2.0）— Neon Shatter: Outpost（霓虹碎晶：外星殖民）

## 1. 技术栈与运行约束

本项目严格延续**零外部依赖、单命令开箱即跑**原则，适配本机实测运行环境（macOS + `Python 3.9.6`，无 Node.js / npm 构建链）。

| 层级 | 技术选型 | 版本与兼容性约束 |
| :--- | :--- | :--- |
| 后端运行时 | Python 3 标准库 | **必须兼容 Python 3.9+**（禁止使用 3.10+ 专属语法如 `match/case`、`X \| Y` 类型联合；如需注解请使用 `from __future__ import annotations` 或 `typing` 模块） |
| 后端核心模块 | `http.server` (`ThreadingHTTPServer`)、`sqlite3`、`json`、`mimetypes`、`urllib.parse`、`pathlib`、`datetime`、`decimal`、`unittest` | 零第三方 PyPI 包依赖 |
| 数据库 | SQLite 3（Python 内置 `sqlite3`） | 启用 `WAL` 模式、`foreign_keys = ON`、`busy_timeout = 5000`，Schema 平滑升级至 `user_version = 2` |
| 前端技术栈 | 原生 HTML5 + CSS3 + ES Modules + HTML5 Canvas 2D + Web Audio API | 零构建工具、零第三方 JS/CSS 框架、零外部 CDN/图片/音频资源 |
| 静态资源托管 | 后端同源托管 `frontend/` | 显式注册 `.js`/`.mjs` → `application/javascript; charset=utf-8`，严格防止路径穿越 |

---

## 2. 目录结构与文件所有权（File Ownership）

为确保多 Agent 协作零冲突，目录与共享文件所有权严格划分如下：

```text
/Users/boyuansun/Desktop/product/
├── .gitignore                     # [总控 Coordinator] 忽略 data/*.db*、__pycache__/、*.pyc、.DS_Store
├── TODO.md                        # [总控 Coordinator] 后续扩展路线图
├── data/                          # [运行时自动生成，不入库] 默认 SQLite 数据目录
│   └── neon_shatter.db            # 默认数据库文件（支持 DB_PATH 覆盖）
├── docs/                          # [项目设计 product-architect / 总控 Coordinator]
│   ├── BRIEF.md                   # V2.0 产品创意简报
│   ├── ARCHITECTURE.md            # 本架构设计文档（V2.0）
│   ├── API_CONTRACT.md            # REST API 契约与固定正/反例（V2.0）
│   └── ACCEPTANCE.md              # 验收清单与可执行验证命令（V2.0）
├── backend/                       # [后端 Agent: Codex 独占负责]
│   ├── __init__.py
│   ├── config.py                  # 环境变量解析（HOST / PORT / DB_PATH / FRONTEND_DIR）
│   ├── catalog.py                 # 【V2 核心】权威静态目录（RESOURCES / FACILITIES / SECTORS / CRYSTALS / GESTURES / THEMES）与效果/奖励纯函数计算
│   ├── db.py                      # SQLite 连接工厂、PRAGMA 配置与 Schema 0/1 → 2 单事务平滑迁移及目录行级兜底同步
│   ├── validation.py              # Python 3.9 严格 JSON 解析、范围/类型/字段/查询校验
│   ├── repository.py              # 偏好设置、殖民地状态读取、原子设施升级、星域出击结算、出击记录、重置殖民地与扩展模块状态层
│   ├── server.py                  # ThreadingHTTPServer、V2 REST API 路由与同源静态文件服务
│   ├── app.py                     # 单命令启动入口 (`python3 -m backend.app`)
│   └── tests/
│       ├── __init__.py
│       ├── test_api.py            # 单元测试与全量契约测试（覆盖 Schema v1→v2 迁移、并发防双花、全部 EX-* 示例）
│       └── smoke_test.py          # 真实 SQLite 依赖冒烟脚本（空库 + V1 旧库迁移 + 子进程真实 HTTP 全闭环 + 重启持久化）
└── frontend/                      # [前端 Agent: product-frontend 独占负责]
    ├── index.html                 # 双视图单页骨架（Outpost Hub 基地总览 + Sector Mission 采掘战场 + 结算浮层 + 偏好/战报抽屉）
    ├── styles/
    │   └── main.css               # 深空科幻前哨站视觉体系与三套霓虹主题 CSS 变量
    └── js/
        ├── main.js                # 应用总控：加载 catalog/state/preferences、视图切换与结算同步闭环
        ├── api.js                 # 同源 REST API 客户端封装
        ├── themes.js              # 三套深夜霓虹主题色板（与后端 theme 枚举一致）
        ├── audio.js               # Web Audio API 实时合成音效引擎（含轨道激光、设施升级与通关凯旋音效）
        ├── input.js               # 统一指针手势状态机（Smash / Laser Slash / Charge Shockwave）
        ├── entities.js            # 数据驱动晶块注册表（CrystalRegistry）、裂纹/碎片/水波纹、飞向能源槽的晶能微粒、轨道激光束特效
        ├── sectorRunner.js        # 单关四阶段波次调度器（calm → warning → surge → cooldown → settle）
        ├── engine.js              # Canvas 2D 60fps 战场物理渲染引擎（直接消费后端 computed_modifiers，含轨道激光自动开火）
        ├── outpostCanvas.js       # 基地背景动态前哨站渲染器（随殖民地等级与 4 座设施等级可视化成长）
        └── ui.js                  # Outpost Hub（资源栏、设施升级卡、6 星域选择卡、战报与重置）+ 战场 HUD + 结算浮层交互
```

### 所有权规则
1. **后端 Agent（Codex）**：仅创建与修改 `backend/` 内文件，不得修改 `frontend/` 或 `docs/`。
2. **前端 Agent（product-frontend）**：仅创建与修改 `frontend/` 内文件，不得修改 `backend/` 或 `docs/`。
3. **总控（Coordinator）与设计 Agent**：负责 `docs/` 及根目录共享文件（`.gitignore`、`TODO.md`、`README.md`）。

---

## 3. 单命令启动与同源托管架构

### 3.1 启动命令与环境变量
```bash
python3 -m backend.app
```

| 环境变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `HOST` | `127.0.0.1` | HTTP 监听主机地址 |
| `PORT` | `8000` | HTTP 监听端口（支持设为 `0` 由 OS 分配空闲端口） |
| `DB_PATH` | `<repo_root>/data/neon_shatter.db` | SQLite 数据库路径；父目录不存在时启动自动递归创建 |
| `FRONTEND_DIR` | `<repo_root>/frontend` | 静态前端根目录 |

### 3.2 同源请求路由分发规则
后端继续使用 `ThreadingHTTPServer` 并发处理请求，`backend/server.py` 按以下优先级分发：

1. **API 路由（`/api` 或 `/api/*`）**：
   - 所有响应必须附带 `Content-Type: application/json; charset=utf-8` 与 `Cache-Control: no-store`。
   - 未知 `/api/*` 返回 `404 NOT_FOUND`；已知路径方法不支持返回 `405 METHOD_NOT_ALLOWED` 并附带 `Allow` 响应头。
   - 对未读完请求体的 `4xx`/`5xx` 拒绝响应，继续保持 V1 已验证的 `shutdown(SHUT_WR)` + 有界排空机制，避免本地 HTTP 客户端收到 TCP Reset。
2. **静态文件路由（其余所有路径）**：
   - 仅允许 `GET` 与 `HEAD`，其它方法返回 `405` 且附带 `Allow: GET, HEAD`。
   - `/` 映射至 `FRONTEND_DIR/index.html`。
   - 严格校验 URL 解码、`..` 分段拦截及 `Path.resolve().is_relative_to(FRONTEND_DIR)`，越界或不存在均返回 `404`。
   - 显式映射 MIME：`.html` → `text/html; charset=utf-8`、`.css` → `text/css; charset=utf-8`、`.js`/`.mjs` → `application/javascript; charset=utf-8`、`.json` → `application/json; charset=utf-8`、`.svg` → `image/svg+xml`。

---

## 4. 高自由度、目录驱动的殖民地后端架构（核心设计）

为满足未来无缝引入**新资源（如 `biomass` / `food` / `alloy`）、外星农田作物种植、科研队列、新设施、新晶块与更多星域章节**，后端严格采用 **Catalog-Driven（目录驱动）+ Row-Based Tables（行式存储）+ JSON 扩展槽** 架构，**严禁将资源种类、设施等级或关卡写死成固定表列**。

### 4.1 权威目录模块（`backend/catalog.py`）
`backend/catalog.py` 是游戏静态配置、升级成本、前置解锁、战斗属性聚合与星域奖励结算的**唯一权威源**，并通过 `GET /api/colony/catalog` 完整下发给前端动态渲染，杜绝前后端硬编码漂移。

#### A. 资源目录（`RESOURCES`）
首版定义 1 种资源，费用与奖励统一采用资源字典（如 `{"energy": 100}`，未来扩展为 `{"energy": 120, "biomass": 30}` 零改表）：

| `id` | `name` | `code` | `unit` | `initial_amount` | `display_order` | 说明 |
| :--- | :--- | :--- | :--- | :---: | :---: | :--- |
| `energy` | `晶能` | `ENG` | `⚡` | `0` | `1` | 外星前哨站核心能源，由星域采掘获得 |

#### B. 晶块目录（`CRYSTALS`）
首版注册 4 类基础晶块，采用统一声明式结构（预留 `tags` 与 `special` 字段供后续护盾晶块、高纯度金晶、冰霜核、分裂母块直接注册）：

| `id` | `name` | `base_hp` | `base_score` | `base_energy` | `radius_min` | `radius_max` | `tags` | `special` |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- | :--- |
| `glass_shard` | `轻脆晶片` | `1` | `100` | `4` | `18` | `26` | `["fragile", "swarm"]` | `null` |
| `prism_block` | `棱镜晶块` | `3` | `260` | `12` | `28` | `36` | `["armored", "refractive"]` | `null` |
| `titan_core` | `重装晶核` | `6` | `600` | `32` | `42` | `52` | `["heavy", "high_yield"]` | `null` |
| `nova_core` | `连锁爆破核` | `1` | `350` | `18` | `26` | `32` | `["volatile", "chain"]` | `{"type": "nova_chain", "blast_radius": 220, "blast_damage": 3, "chain_delay_ms": 80}` |

- 关卡内实际晶块血量：统一采用**正数半入（Half-Up）**消除 Python `round` 银行家舍入与 JS `Math.round` 的分歧：`max(1, floor(base_hp * sector.hp_multiplier + 0.5))`（例如 Sector 3 的棱镜晶块 `3 * 1.5 = 4.5` 在前后端均固定为 `5 HP`）。

#### C. 殖民地设施目录（`FACILITIES`）
每座设施包含 `id`、`name`、`subtitle`、`category`、`description`、`initial_level`、`max_level`、`display_order`、`unlock_requirements`（格式 `{"cleared_sectors": [...], "facility_levels": {...}}`）以及逐级定义 `levels`（`level`、`cost` 资源映射、`effects`、`summary`）：

1. **`weapon_core`（武器能源核心）** — `category: "combat"`, `initial_level: 1`, `max_level: 5`, `unlock_requirements: {"cleared_sectors": [], "facility_levels": {}}`
   | 等级 | 升至此级费用（`cost`） | `damage_multiplier` | `smash_damage` | `slash_damage` | `shockwave_min_damage` | `shockwave_max_damage` |
   | :---: | :--- | :---: | :---: | :---: | :---: | :---: |
   | Lv.1（初始） | `{}` | `1.0` | `3` | `1` | `2` | `5` |
   | Lv.2 | `{"energy": 100}` | `1.4` | `4` | `2` | `3` | `7` |
   | Lv.3 | `{"energy": 240}` | `1.8` | `6` | `2` | `4` | `9` |
   | Lv.4 | `{"energy": 480}` | `2.4` | `8` | `3` | `5` | `12` |
   | Lv.5 | `{"energy": 850}` | `3.0` | `10` | `3` | `7` | `16` |

2. **`energy_refinery`（晶能熔炉）** — `category: "economy"`, `initial_level: 0`, `max_level: 5`, `unlock_requirements: {"cleared_sectors": [], "facility_levels": {}}`
   | 等级 | 升至此级费用（`cost`） | `energy_multiplier` |
   | :---: | :--- | :---: |
   | Lv.0（未建） | `{}` | `1.0` |
   | Lv.1 | `{"energy": 80}` | `1.2` |
   | Lv.2 | `{"energy": 200}` | `1.4` |
   | Lv.3 | `{"energy": 400}` | `1.6` |
   | Lv.4 | `{"energy": 700}` | `1.8` |
   | Lv.5 | `{"energy": 1100}` | `2.0` |

3. **`resonance_spire`（共振放大塔）** — `category: "synergy"`, `initial_level: 0`, `max_level: 5`, `unlock_requirements: {"cleared_sectors": [], "facility_levels": {}}`
   | 等级 | 升至此级费用（`cost`） | `combo_window_sec` | `fever_threshold` | `fever_score_multiplier` | `fever_energy_bonus_rate` |
   | :---: | :--- | :---: | :---: | :---: | :---: |
   | Lv.0（未建） | `{}` | `2.2` | `12` | `1.25` | `0.0` |
   | Lv.1 | `{"energy": 90}` | `2.5` | `12` | `1.4` | `0.08` |
   | Lv.2 | `{"energy": 210}` | `2.8` | `11` | `1.55` | `0.16` |
   | Lv.3 | `{"energy": 420}` | `3.1` | `11` | `1.7` | `0.24` |
   | Lv.4 | `{"energy": 720}` | `3.4` | `10` | `1.85` | `0.32` |
   | Lv.5 | `{"energy": 1150}` | `3.7` | `10` | `2.0` | `0.4` |

4. **`orbital_harvester`（轨道采集阵列）** — `category: "automation"`, `initial_level: 0`, `max_level: 5`, `unlock_requirements: {"cleared_sectors": ["sector_1"], "facility_levels": {}}`
   | 等级 | 升至此级费用（`cost`） | `orbital_enabled` | `orbital_interval_sec` | `orbital_damage` | `orbital_beams` |
   | :---: | :--- | :---: | :---: | :---: | :---: |
   | Lv.0（未建） | `{}` | `false` | `0.0` | `0` | `0` |
   | Lv.1 | `{"energy": 140}` | `true` | `4.5` | `2` | `1` |
   | Lv.2 | `{"energy": 300}` | `true` | `3.6` | `3` | `1` |
   | Lv.3 | `{"energy": 540}` | `true` | `2.9` | `4` | `2` |
   | Lv.4 | `{"energy": 880}` | `true` | `2.3` | `6` | `2` |
   | Lv.5 | `{"energy": 1350}` | `true` | `1.8` | `8` | `3` |

- **综合殖民地等级**：`colony_level = sum(level for all catalog facilities)`（初始 `1`，首版满级 `max_colony_level = 20`）。
- **聚合战斗修正（`computed_modifiers`）**：由后端 `catalog.compute_modifiers(facility_levels)` 统一生成上述 14 个扁平数值字段，前端直接消费，不重复维护等级公式。

#### D. 星域关卡目录（`SECTORS`）
首版定义 6 个递进星域关卡（`sector_1` 初始解锁，其余通关前一关后由后端原子解锁）：

| `id` | `order` | `name` | `subtitle` | `duration_sec`（`calm`/`warning`/`surge`/`cooldown`） | `hp_multiplier` | `energy_multiplier` | `target_energy` | `star_thresholds` | `first_clear_rewards` | `next_sector_id` | `spawn_weights` (`glass`/`prism`/`titan`/`nova`) |
| :--- | :---: | :--- | :--- | :--- | :---: | :---: | :---: | :--- | :--- | :--- | :--- |
| `sector_1` | 1 | `浅层碎晶带` | `Shallow Shard Belt` | `45` (`12 / 2.4 / 24.6 / 6`) | `1.0` | `1.0` | `160` | `[160, 260, 380]` | `{"energy": 120}` | `sector_2` | `65 / 22 / 5 / 8` |
| `sector_2` | 2 | `折射棱镜环` | `Refraction Prism Ring` | `48` (`12 / 2.4 / 27.6 / 6`) | `1.25` | `1.25` | `320` | `[320, 480, 680]` | `{"energy": 200}` | `sector_3` | `48 / 32 / 10 / 10` |
| `sector_3` | 3 | `高能裂谷` | `High-Energy Rift` | `52` (`13 / 2.4 / 30.6 / 6`) | `1.5` | `1.5` | `520` | `[520, 760, 1050]` | `{"energy": 320}` | `sector_4` | `36 / 32 / 18 / 14` |
| `sector_4` | 4 | `钛晶矿脉区` | `Titan Vein Expanse` | `55` (`13 / 2.4 / 33.6 / 6`) | `1.9` | `1.85` | `820` | `[820, 1180, 1600]` | `{"energy": 480}` | `sector_5` | `28 / 32 / 26 / 14` |
| `sector_5` | 5 | `脉冲星震带` | `Pulsar Quake Zone` | `58` (`14 / 2.4 / 35.6 / 6`) | `2.4` | `2.2` | `1200` | `[1200, 1700, 2300]` | `{"energy": 700}` | `sector_6` | `24 / 30 / 28 / 18` |
| `sector_6` | 6 | `深空母脉核心` | `Deep Motherlode Core` | `60` (`14 / 2.4 / 37.6 / 6`) | `3.0` | `2.6` | `1750` | `[1750, 2450, 3300]` | `{"energy": 1000}` | `null` | `20 / 28 / 32 / 20` |

#### E. 权威出击晶能结算公式（整数精确计算，零浮点漂移）
为杜绝 Python 与 JavaScript 浮点四舍五入差异，后端与前端共用以下**纯整数整除公式**：

1. `raw_crystal_energy = sum(crystals[cid] * CRYSTALS[cid].base_energy for cid in CRYSTALS)`
2. `sector_energy_pct = int(round(sector.energy_multiplier * 100))`
3. `refinery_energy_pct = int(round(modifiers.energy_multiplier * 100))`
4. `fever_bonus_pct = int(round(modifiers.fever_energy_bonus_rate * 100))`
5. `base_energy_earned = (raw_crystal_energy * sector_energy_pct * refinery_energy_pct) // 10000`
6. `fever_energy_bonus = (base_energy_earned * fever_shattered * fever_bonus_pct) // (shattered_total * 100)`（若 `shattered_total == 0` 则为 `0`）
7. `mission_energy = base_energy_earned + fever_energy_bonus`
8. **通关与星级判定**：
   - `stars = sum(1 for threshold in sector.star_thresholds if mission_energy >= threshold)`（范围 `0..3`）
   - `cleared = (mission_energy >= sector.target_energy)`（等价于 `stars >= 1`，与 `exit_reason` 无关；撤退时若未达标依然 100% 发放 `mission_energy` 实现 Zero-Loss Return）
9. **首通奖励与解锁**：
   - 仅当 `cleared == True` 且该关 `sector_progress.first_clear_claimed == 0` 时：发放 `sector.first_clear_rewards`、置 `first_clear_claimed = 1`、并将 `sector.next_sector_id`（若非 `null`）置为 `unlocked = 1`。

---

## 5. SQLite Schema v2 数据模型与平滑迁移策略

### 5.1 连接初始化与 Schema 0 / 1 → 2 平滑迁移
每次后端启动（或测试初始化）调用 `init_db(db_path)`：

1. 自动递归创建 `db_path` 父目录。
2. `get_connection(db_path)` 每次建立连接后立即执行：
   ```sql
   PRAGMA foreign_keys = ON;
   PRAGMA busy_timeout = 5000;
   ```
   并在 `init_db(db_path)` 中于事务外执行 `PRAGMA journal_mode = WAL;` 并校验返回值。
3. 在**单个显式 `BEGIN IMMEDIATE` 事务**内逐条调用 `cursor.execute()`（**严格禁止使用 `executescript()`**，避免 Python 3.9 隐式提交事务破坏迁移原子性）：
   - 读取 `PRAGMA user_version`：
     - **`version == 0`（全新空库）**：先创建 `preferences` 表，再创建全部 Schema v2 表与索引，最后写入 `PRAGMA user_version = 2`。
     - **`version == 1`（既有 V1 数据库）**：**完整保留原有 `preferences` 表及其用户设置行**（并温和保留原有 `sessions` 表，不做破坏性 `DROP TABLE`），创建全部 Schema v2 新表与索引，最后写入 `PRAGMA user_version = 2`。
     - **`version == 2`**：跳过建表，直接执行幂等目录种子对齐。
     - **`version > 2`**：直接抛出明确版本不兼容异常并拒绝启动，防止低版本代码破坏高版本库。
   - **目录驱动幂等种子对齐（每次启动必执行，`INSERT OR IGNORE`）**：
     - 兜底 `preferences (id = 1)` 默认行；
     - 遍历 `catalog.RESOURCES` 对 `colony_resources` 执行 `INSERT OR IGNORE`；
     - 遍历 `catalog.FACILITIES` 对 `colony_facilities` 执行 `INSERT OR IGNORE`（写入 `initial_level`）；
     - 遍历 `catalog.SECTORS` 对 `sector_progress` 执行 `INSERT OR IGNORE`（`sector_1` 为 `unlocked = 1`，其余为 `0`）。
   - 未来只要在 `backend/catalog.py` 新增资源、设施或星域，重启服务即自动补齐对应行，无需改动表结构。
4. **严格事务覆盖规则**：
   - 设施升级、出击结算、偏好更新与殖民地重置的全部“读取 → 校验 → 写入”必须完整包裹在同一个 `BEGIN IMMEDIATE` 事务内（避免先读后锁造成并发双花或首通重复发放）；
   - `GET /api/colony/state` 与 `GET /api/missions`（`items` + `total`）必须在同一个只读事务快照内读取；
   - 账本整数累加前校验结果不超过 SQLite 64 位有符号整数上限 `9223372036854775807`，溢出时整笔事务回滚；
   - 仓储层保证 `state_json` 与 `metadata_json` 写入与读出时顶层必为 JSON 对象（`dict`）。

### 5.2 数据表结构（Schema v2）

#### 表 1：`preferences`（与 V1 完全兼容，升级保留原数据）
```sql
CREATE TABLE IF NOT EXISTS preferences (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    theme TEXT NOT NULL DEFAULT 'cyber_cyan_pink'
        CHECK (theme IN ('cyber_cyan_pink', 'aurora_violet_blue', 'lava_amber')),
    sound_enabled INTEGER NOT NULL DEFAULT 1 CHECK (sound_enabled IN (0, 1)),
    volume REAL NOT NULL DEFAULT 0.75 CHECK (volume >= 0.0 AND volume <= 1.0),
    screen_shake REAL NOT NULL DEFAULT 0.7 CHECK (screen_shake >= 0.0 AND screen_shake <= 1.0),
    updated_at TEXT NOT NULL
);
```

#### 表 2：`colony_resources`（多资源账本，行式存储）
```sql
CREATE TABLE IF NOT EXISTS colony_resources (
    resource_id TEXT PRIMARY KEY NOT NULL,
    amount INTEGER NOT NULL DEFAULT 0 CHECK (typeof(amount) = 'integer' AND amount >= 0),
    total_earned INTEGER NOT NULL DEFAULT 0 CHECK (typeof(total_earned) = 'integer' AND total_earned >= 0),
    total_spent INTEGER NOT NULL DEFAULT 0 CHECK (typeof(total_spent) = 'integer' AND total_spent >= 0),
    updated_at TEXT NOT NULL
);
```

#### 表 3：`colony_facilities`（行式设施状态表 + 每设施扩展 JSON 槽）
```sql
CREATE TABLE IF NOT EXISTS colony_facilities (
    facility_id TEXT PRIMARY KEY NOT NULL,
    level INTEGER NOT NULL DEFAULT 0 CHECK (typeof(level) = 'integer' AND level >= 0),
    state_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
);
```

#### 表 4：`colony_modules`（通用殖民地子系统状态槽）
```sql
CREATE TABLE IF NOT EXISTS colony_modules (
    module_id TEXT PRIMARY KEY NOT NULL,
    schema_version INTEGER NOT NULL DEFAULT 1 CHECK (typeof(schema_version) = 'integer' AND schema_version >= 1),
    state_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
);
```
- 专供未来扩展外星农田种植（`hydroponic_farm` 地块与作物计时）、科研队列、生态舱等独立子系统使用。V2 后端在 `repository.py` 中提供 `get_module_state` / `upsert_module_state` 复用原语，并在 `GET /api/colony/state` 的 `modules` 字段返回当前模块字典（首版默认空对象 `{}`）。

#### 表 5：`sector_progress`（行式星域关卡进度表）
```sql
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
);
```

#### 表 6：`mission_runs`（星域出击结算流水表，支持 `client_run_id` 防重幂等）
```sql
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
    base_energy_earned INTEGER NOT NULL CHECK (base_energy_earned >= 0),
    fever_energy_bonus INTEGER NOT NULL DEFAULT 0 CHECK (fever_energy_bonus >= 0),
    mission_energy INTEGER NOT NULL CHECK (mission_energy >= 0),
    first_clear_rewards_json TEXT NOT NULL DEFAULT '{}',
    total_rewards_json TEXT NOT NULL DEFAULT '{}',
    crystals_json TEXT NOT NULL,
    gestures_json TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    played_date TEXT NOT NULL,
    created_at TEXT NOT NULL,
    CHECK (fever_shattered <= shattered_total),
    CHECK (mission_energy = base_energy_earned + fever_energy_bonus)
);
```

#### 索引设计
```sql
CREATE INDEX IF NOT EXISTS idx_mission_runs_created_at ON mission_runs (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_mission_runs_sector_created ON mission_runs (sector_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_mission_runs_played_date ON mission_runs (played_date);
```
- `crystals_json`、`gestures_json`、`first_clear_rewards_json`、`total_rewards_json`、`metadata_json` 全面采用 JSON 映射存储，未来新增晶块类型、武器手势或副产物资源无需修改 `mission_runs` 表结构。

---

## 6. 前端架构设计（Outpost Hub ↔ Sector Mission 双视图闭环）

彻底移除 V1 旧无尽模式，应用状态清晰划分为两大视图：**Outpost 基地总览界面（`hub`）** 与 **Sector 采掘战场（`mission`）**。

### 6.1 Outpost 基地总览界面（`outpostCanvas.js` + `ui.js`）
- **动态前哨站背景画布（`outpostCanvas.js`）**：
  - 全屏深空星尘背景下，实时绘制外星殖民地前哨站轮廓与能量枢纽。
  - 建筑视觉随 `colony_level` 与 4 座设施等级即时点亮演化：
    - `weapon_core` 等级越高，主炮塔充能环越亮、射线光晕越强；
    - `energy_refinery` 点亮熔炉能源管道与流动晶能颗粒；
    - `resonance_spire` 激活顶部脉冲共振环波纹；
    - `orbital_harvester`（Lv.>=1）在基地上方轨道渲染环绕卫星与瞄准光束。
- **顶部资源与操作栏**：实时展示多资源余额（由 `catalog.resources` 动态渲染，首版显示 ⚡ 晶能）、殖民地综合等级（`Lv.X / 20`）、星域总星数（`★ / 18`）、近期出击战报抽屉按钮、偏好设置（主题/音量/静音/屏震）与「重置殖民地存档」入口（需二次确认，保留偏好设置）。
- **星域选择区（Sector Map Cards）**：根据 `catalog.sectors` 与 `state.sectors` 动态渲染 6 张星域卡片，显示关卡序号、名称、硬度/晶能倍率、达标配额、首通奖励标签、已获星级（`★★★`）与锁定/解锁态；点击已解锁星域立即出击。
- **殖民地设施升级面板（Facility Cards）**：根据 `catalog.facilities` 与 `state.facilities` 动态渲染 4 座设施卡片，展示当前等级、当前与下一级效果对比、所需资源费用（多资源映射动态渲染）、前置条件提示（如轨道阵列提示需通关 Sector 1）与一键升级按钮；升级成功播放合成升级音效并触发前哨站建筑点亮闪光。

### 6.2 Sector 采掘战场（`sectorRunner.js` + `engine.js` + `entities.js` + `input.js`）
- **单关四阶段固定节奏（`sectorRunner.js`）**：
  1. `calm`（铺垫采掘期）：按当前星域 `spawn_weights` 温和刷晶，帮助热身与积累连击。
  2. `warning`（2.4s）：弹出霓虹脉冲横幅 **「⚡ 一大波矿脉晶块正在来袭！」** 并播放低频预警脉冲音。
  3. `surge`（矿脉潮涌期）：高密度涌出晶块与连锁爆破核，火力全开收割晶能。
  4. `cooldown`（6s）：停止新刷晶，留出收尾清屏窗口，结束后自动结算提交 `POST /api/missions`。
  - **无扣血、无 Game Over**：飘出画布的晶块静静消散；顶部 HUD 提供实时晶能采集进度条（标注 1★/2★/3★ 刻度）、剩余时间、阶段标识、Combo/Fever 指示，以及随时可用的「重开本关」与「撤退带回」按钮（撤退同样结算已收集晶能，零损失返回基地）。
- **无缝三手势 + 殖民地战斗加成（`input.js` & `engine.js`）**：
  - 点击重击（`smash`）、激光切割（`slash`）、蓄力冲击波（`shockwave`）保持零模式切换无缝触发，伤害直接读取后端下发的 `computed_modifiers`（`smash_damage` / `slash_damage` / `shockwave_min_damage..max_damage`）。
  - 连击窗口（`combo_window_sec`）与 Fever 阈值/倍率（`fever_threshold` / `fever_score_multiplier` / `fever_energy_bonus_rate`）同样由 `computed_modifiers` 驱动。
  - **轨道采集阵列实战支持**：当 `computed_modifiers.orbital_enabled === true` 时，`engine.js` 按 `orbital_interval_sec` 周期自动从画布顶部轨道向下发射 `orbital_beams` 道高能霓虹激光锁定场内高价值/存活晶块，造成 `orbital_damage` 伤害并渲染光束灼烧粒子、播放专属轨道激光音，计入 `gestures.orbital`。
- **数据驱动晶块注册表与晶能收集微粒（`entities.js`）**：
  - 通过 `CrystalRegistry` 按 `crystal_id` 管理渲染与特性行为，为 `TODO.md` 新晶块扩展预留干净注册口。
  - 每次击碎晶块除原有爆裂碎片与水波纹外，额外生成若干发光「晶能微粒（Energy Orbs）」沿曲线飞向顶部能源槽并触发槽位脉冲发光，强化采矿收集正反馈。
- **结算浮层（Mission Settlement Modal）**：
  - 展示本局是否通关、获得星级（0~3★）、基础晶能 + Fever 共振加成 + 首通奖励明细、解锁新星域横幅与最新殖民地晶能余额，提供「返回殖民地建设（高亮可升级红点）」与「再次出击 / 挑战下一星域」按钮。

### 6.3 前后端状态同步策略（`main.js` & `api.js`）
1. 启动时并发拉取 `GET /api/colony/catalog`、`GET /api/colony/state`、`GET /api/preferences`，应用主题与音效后进入 Outpost Hub。
2. 每局出击开始生成唯一 `client_run_id`（`run_<timestamp>_<random>`）；单局结算时串行防重提交一次 `POST /api/missions`，并用响应返回的权威 `colony_state` 直接覆盖前端本地殖民地状态，零状态漂移。
3. 设施升级调用 `POST /api/colony/facilities/{facility_id}/upgrade`（请求期间锁定按钮防连点），成功后以返回的 `colony_state` 立即刷新设施等级、资源余额与前哨站视觉。
4. 重置殖民地调用 `POST /api/colony/reset`，成功后用返回的初始 `colony_state` 刷新界面，保留 `preferences`。
5. 偏好修改防抖调用 `PUT /api/preferences` 持久化。

---

## 7. 开发执行模式

本项目采用**默认串行单分支执行模式**：

1. **Stage 2（当前阶段）**：设计 Agent 交付 V2.0 `ARCHITECTURE.md`、`API_CONTRACT.md`、`ACCEPTANCE.md`，经用户确认冻结。
2. **Stage 3A（后端实现）**：后端 Agent（Codex）在主分支完成 `backend/`（含 `catalog.py`、Schema v2 迁移、V2 REST API、全量 `unittest` 与真实 SQLite 冒烟测试）并全绿通过。
3. **Checkpoint Commit**：总控复核后端实现与测试后提交后端阶段 checkpoint commit。
4. **Stage 3B（前端实现）**：前端 Agent（`product-frontend`）对接运行中的真实 V2 后端完成 `frontend/` 实现与联调。
5. **Stage 4 & 5（集成与独立审阅验收）**：独立审阅 Agent（`product-reviewer`）严格按 `docs/ACCEPTANCE.md` 执行命令、静态校验与浏览器实机验收，全部通过后交付。
