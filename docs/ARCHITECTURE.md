# 系统架构设计（ARCHITECTURE）— Neon Shatter（霓虹碎晶狂潮）

## 1. 技术栈与运行约束

本项目严格遵循**零外部依赖、单命令开箱即跑**原则，适配本机实测运行环境（macOS + `Python 3.9.6`，无 Node.js / npm 构建链）。

| 层级 | 技术选型 | 版本与兼容性约束 |
| :--- | :--- | :--- |
| 后端运行时 | Python 3 标准库 | **必须兼容 Python 3.9+**（禁止使用 3.10+ 专属语法如 `match/case`；类型注解需使用 `from __future__ import annotations` 或 `typing` 模块） |
| 后端核心模块 | `http.server` (`ThreadingHTTPServer`)、`sqlite3`、`json`、`mimetypes`、`urllib.parse`、`pathlib`、`datetime`、`unittest` | 零第三方 PyPI 包依赖 |
| 数据库 | SQLite 3（Python 内置 `sqlite3`） | 启用 `WAL` 模式、`foreign_keys = ON`、`busy_timeout = 5000` |
| 前端技术栈 | 原生 HTML5 + CSS3 + ES Modules + HTML5 Canvas 2D + Web Audio API | 零构建工具、零第三方 JS/CSS 框架、零外部图片/音频文件 |
| 静态资源托管 | 后端同源托管 `frontend/` | 显式注册 `.js`/`.mjs` → `application/javascript; charset=utf-8`，确保浏览器 ES Modules 正常加载 |

---

## 2. 目录结构与文件所有权（File Ownership）

为防止跨角色修改冲突，目录与共享文件所有权严格划分如下：

```text
/Users/boyuansun/Desktop/product/
├── .gitignore                     # [总控 Coordinator] 忽略 data/*.db*、__pycache__/、*.pyc、.DS_Store
├── data/                          # [运行时自动生成，不入库] 默认 SQLite 数据目录
│   └── neon_shatter.db            # 默认数据库文件（支持 DB_PATH 覆盖）
├── docs/                          # [项目设计 product-architect / 总控 Coordinator]
│   ├── BRIEF.md                   # 产品创意简报
│   ├── ARCHITECTURE.md            # 本架构设计文档
│   ├── API_CONTRACT.md            # REST API 契约与固定正/反例
│   └── ACCEPTANCE.md              # 验收清单与可执行命令
├── backend/                       # [后端 Agent: Codex 独占负责]
│   ├── __init__.py
│   ├── config.py                  # 环境变量解析（HOST / PORT / DB_PATH / FRONTEND_DIR）
│   ├── db.py                      # SQLite 连接管理、PRAGMA 配置与自动建表迁移
│   ├── validation.py              # JSON 解析与严格类型/范围/一致性校验
│   ├── repository.py              # 偏好设置、局次 CRUD、统计聚合与清空历史数据层
│   ├── server.py                  # ThreadingHTTPServer、REST API 路由与同源静态文件服务
│   ├── app.py                     # 单命令启动入口 (`python3 -m backend.app`)
│   └── tests/
│       ├── __init__.py
│       ├── test_api.py            # 单元测试与全量 API 契约测试（覆盖 API_CONTRACT 全部示例）
│       └── smoke_test.py          # 真实 SQLite 依赖冒烟脚本（空库迁移 + 种子数据 + 子进程 HTTP 校验）
└── frontend/                      # [前端 Agent: product-frontend 独占负责]
    ├── index.html                 # 主页面：全屏深空画布 + 轻量浮层 HUD + 抽屉式战绩看板与偏好设置
    ├── styles/
    │   └── main.css               # 深夜暗色视觉体系与三套霓虹主题 CSS 变量
    └── js/
        ├── main.js                # 应用入口、主循环挂载、前后端状态同步调度
        ├── api.js                 # 同源 REST API 客户端封装（带优雅容错）
        ├── themes.js              # 三套配色主题色板定义（与后端 theme 枚举一致）
        ├── audio.js               # Web Audio API 零素材实时合成音效引擎
        ├── input.js               # 统一指针手势状态机（Smash / Laser Slash / Charge Shockwave）
        ├── entities.js            # 四类晶块、裂纹渲染、碎片粒子与水波纹物理实体
        ├── waveManager.js         # PVZ 式波次节奏调度器（Calm → Warning → Surge 无限循环）
        ├── engine.js              # Canvas 2D 60fps 物理与渲染引擎（加色光晕、屏震、Combo/Fever、Nova 连锁）
        └── ui.js                  # HUD、大波预警横幅、个人纪录看板、近期局次列表与偏好面板交互
```

### 所有权规则
1. **后端 Agent（Codex）**：仅创建和修改 `backend/` 目录内文件，不得修改 `frontend/` 或 `docs/`。
2. **前端 Agent（product-frontend）**：仅创建和修改 `frontend/` 目录内文件，不得修改 `backend/` 或 `docs/`。
3. **总控（Coordinator）与设计 Agent**：负责 `docs/` 以及根目录共享文件（如 `.gitignore`、可选 `README.md`）。

---

## 3. 单命令启动与同源托管架构

### 3.1 启动命令与环境变量
```bash
python3 -m backend.app
```

支持以下环境变量（方便开发、自动化测试与真实冒烟隔离端口和数据库）：

| 环境变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `HOST` | `127.0.0.1` | HTTP 监听主机地址 |
| `PORT` | `8000` | HTTP 监听端口（支持设为 `0` 由操作系统分配空闲端口） |
| `DB_PATH` | `<repo_root>/data/neon_shatter.db` | SQLite 数据库文件路径；若父目录不存在，启动时自动递归创建 |
| `FRONTEND_DIR` | `<repo_root>/frontend` | 静态前端根目录 |

### 3.2 同源请求路由分发规则
后端使用 `ThreadingHTTPServer` 并发处理请求，所有路径在 `backend/server.py` 中按以下优先级分发：

1. **API 路由（`/api` 或 `/api/*`）**：
   - 交由 REST API 路由器处理，始终返回 `Content-Type: application/json; charset=utf-8` 与 `Cache-Control: no-store`。
   - 未知 `/api/*` 路径返回 `404` JSON 错误；已知路径但方法不支持返回 `405` JSON 错误并附带 `Allow` 响应头。
2. **静态文件路由（其余所有路径）**：
   - 仅允许 `GET` 与 `HEAD` 方法，其它方法返回 `405`。
   - `/` 自动映射到 `FRONTEND_DIR/index.html`。
   - 对请求路径执行 URL 解码与 `Path.resolve()` 规范化，严格校验目标路径位于 `FRONTEND_DIR` 内部；任何目录穿越（如 `/../backend/app.py`）或不存在的文件均返回 `404`。
   - 强制映射关键 MIME 类型：
     - `.html` → `text/html; charset=utf-8`
     - `.css` → `text/css; charset=utf-8`
     - `.js` / `.mjs` → `application/javascript; charset=utf-8`
     - `.json` → `application/json; charset=utf-8`
     - `.svg` → `image/svg+xml`

---

## 4. SQLite 数据模型与迁移逻辑

### 4.1 连接初始化与迁移策略
每次后端启动（或测试初始化数据库）时调用 `init_db(db_path)`：
1. 确保 `db_path` 父目录存在。
2. 封装统一连接工厂 `get_connection(db_path)`：**每个新建立的 SQLite 连接**均立即执行：
   ```sql
   PRAGMA foreign_keys = ON;
   PRAGMA busy_timeout = 5000;
   ```
   并在 `init_db(db_path)` 中启用 `PRAGMA journal_mode = WAL;`。
3. 在**单个显式事务**内逐条调用 `cursor.execute()`（**禁止使用 `executescript()`**，因为 Python 3.9 中 `executescript()` 会隐式提交外层事务）：
   - 检查 `PRAGMA user_version`；
   - 若为 `0`，依次执行 Schema v1 建表语句、索引创建语句、`preferences` 默认行（`INSERT OR IGNORE`），最后写入 `PRAGMA user_version = 1` 并原子提交；
   - 若版本已 `>= 1`，仍以 `INSERT OR IGNORE` 兜底确保 `preferences` 存在 `id = 1` 默认行。
4. 每次 HTTP 请求通过短生命周期连接访问 SQLite，写操作均在显式事务内原子提交。

### 4.2 数据表结构（Schema v1）

#### 表 1：`preferences`（单用户偏好设置）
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
- 默认种子行：`id = 1`, `theme = 'cyber_cyan_pink'`, `sound_enabled = 1`, `volume = 0.75`, `screen_shake = 0.7`, `updated_at = <ISO-8601 UTC>`。

#### 表 2：`sessions`（游玩局次与解压战绩）
```sql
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
);
```

#### 索引设计
```sql
CREATE INDEX IF NOT EXISTS idx_sessions_created_at ON sessions (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_played_date ON sessions (played_date);
```
- `client_session_id` 的 `UNIQUE` 约束自动创建唯一索引，用于保证防重复提交语义（重复 `POST /api/sessions` 返回 `409 Conflict`）。
- `played_date` 存储服务器本机日期（`YYYY-MM-DD`），用于 `/api/stats/summary` 快速准确聚合「今日击碎数（`today_shattered`）」。

---

## 5. 前端核心模块设计（Canvas 2D + Web Audio API）

### 5.1 统一手势状态机（`frontend/js/input.js`）
所有三种破坏手势在主画布内基于 Pointer Events（`pointerdown` / `pointermove` / `pointerup` / `pointercancel`）无缝识别，玩家无需切换工具栏模式：

| 手势 | 触发判定条件 | 物理与伤害效果 | 视觉与音效反馈 |
| :--- | :--- | :--- | :--- |
| **点击重击 (`smash`)** | 按下后最大位移 `< 18px` 且按住时长 `< 260ms` 松开 | 对落点及小半径内命中晶块造成高额单体伤害（`3 HP`），高效破甲重装晶核 | 击碎闪光、定向尖锐裂片、霓虹水波纹、柔和屏震、低沉冲击音 + 脆裂音 |
| **激光切割 (`slash`)** | 按下后位移 `>= 18px` 进入划切态 | 沿指针轨迹线段判定相交晶块，对路径上每个晶块造成 `1 HP` 切割伤害（带 `140ms` 单晶块防同帧重伤冷却），一划秒碎轻脆晶片与爆破核 | 发光霓虹激光拖尾、切口火花飞溅、高频激光划鸣音 |
| **蓄力冲击波 (`shockwave`)** | 按下后保持位移 `< 18px` 持续 `>= 260ms` 进入蓄力态（约 `1200ms` 满蓄），松开释放 | 以落点为中心释放随蓄力比例缩放的大范围冲击波（半径 `160px ~ 360px`，伤害 `2 ~ 5 HP`），轰碎范围内所有晶块并向外推飞粒子 | 蓄力收束光环 + 递增低频嗡鸣；释放时多层扩散霓虹冲击环 + 强屏震 + 低频爆破音 |

### 5.2 四类霓虹晶块与实体物理（`frontend/js/entities.js` & `engine.js`）
- **`glass_shard`（轻脆晶片）**：`1 HP`，小体积多边形，数量多、漂移轻快，基础分 `100`，激光连切收割主力。
- **`prism_block`（棱镜晶块）**：`2 ~ 3 HP`，中等六边形/菱形，受击时根据损失血量在晶面叠加发光裂纹折线与受击闪白，基础分 `260`。
- **`titan_core`（重装晶核）**：`4 ~ 5 HP`，大体积双层脉冲晶核，移动沉稳缓慢，需连续重击或蓄力冲击波轰碎；碎裂时爆出密集大裂片并触发强屏震，基础分 `600`。
- **`nova_core`（连锁爆破核）**：`1 HP`，带呼吸光环的特殊晶核；击碎后触发半径 `220px` 的多米诺范围爆破（造成 `3 HP` 伤害），若波及另一个 `nova_core` 则延迟 `80ms` 形成链式连锁引爆，基础分 `350`。
- **粒子与光效**：碎片粒子受重力、空气阻尼、边缘柔和反弹与生命周期淡出控制；核心光晕使用 `globalCompositeOperation = 'lighter'` 加色混合呈现深夜霓虹质感。

### 5.3 PVZ 式波次调度（`frontend/js/waveManager.js`）
每个波次 `Wave N (N >= 1)` 无限循环推进，**无扣血、无 Game Over**：
1. **铺垫期（`calm`，约 10~12 秒）**：零星刷出轻脆晶片与少量棱镜晶块，节奏舒缓，方便热身与蓄力。
2. **大波预警（`warning`，约 2.6 秒）**：暂停新刷怪，屏幕中央弹出醒目霓虹脉冲横幅 **「⚡ 一大波晶块正在来袭！」**（附带 `WAVE N · SURGE INCOMING`），同步播放 Web Audio 低频预警脉冲音。
3. **狂潮期（`surge`，约 14~18 秒）**：高频涌入密集轻脆晶片，夹杂棱镜晶块、重装晶核与连锁爆破核；狂潮期结束并稍作缓冲后自动进入 `Wave N + 1`，并向后端同步本局战绩。
4. **自然消散与新一轮**：未被击碎而飘出画布的晶块静静消散，无任何惩罚；玩家可随时点击 HUD 上的「新一轮」结算当前局次并重置为新 `client_session_id` 的 Wave 1。

### 5.4 连击升温、音效合成与配色主题（`audio.js` & `themes.js`）
- **Combo & Fever**：在 `2.2s` 窗口内持续击碎递增连击数与得分倍率；`combo >= 12` 激活 Fever 状态，屏幕四边出现柔和霓虹呼吸光晕，碎裂合成音基频随连击逐级升调。
- **Web Audio API 实时合成**：首次指针交互自动解锁 `AudioContext`，使用振荡器（`OscillatorNode`）、噪声缓冲（Noise Buffer）、双二阶滤波器（`BiquadFilterNode`）与包络增益实时生成清脆裂音、重击低音、激光划声、蓄力嗡鸣与大波预警音。
- **三套霓虹配色主题**：
  - `cyber_cyan_pink`（赛博青粉）
  - `aurora_violet_blue`（极光紫蓝）
  - `lava_amber`（熔岩琥珀）

### 5.5 前后端同步策略（`frontend/js/main.js` & `api.js`）
- 页面加载时并发请求 `GET /api/preferences`、`GET /api/stats/summary`、`GET /api/sessions?limit=10`，立即应用已保存主题、音量与屏震设置并填充数据看板。
- 游玩过程中：
  - 每局开始在前端生成唯一 `client_session_id`（例如 `sess_<timestamp>_<random>`）。
  - 同一局的所有 `POST /api/sessions` 与 `PUT /api/sessions/{id}` 写入**严格串行排队发送**（合并等待中的较新快照），防止乱序导致旧快照覆盖新战绩。
  - 当该局首次有击碎记录并触发同步点（如完成一波狂潮、打开战绩看板、点击「新一轮」或触发 `pagehide`）时：
    - 若尚未落库，调用 `POST /api/sessions` 创建记录并缓存后端返回的 `id`。
    - 若已落库，调用 `PUT /api/sessions/{id}` 整体替换该局最新可写快照，既保证不丢数据又杜绝同局重复入库。
  - **无限游玩与字段上限衔接**：若连续游玩使任一统计字段逼近契约上限（例如 `duration_sec >= 86400` 或计数接近 `999999`），前端在保持画布无感继续游玩的同时，自动封存提交当前段最后一个合法快照，并无缝切换新的 `client_session_id` 继续统计下一段。
  - 修改主题、静音开关、音量或屏震强度时，即时更新画布/音频并防抖调用 `PUT /api/preferences` 持久化。
  - 在战绩看板点击「清空历史」并确认后：前端先取消待发同步并等待任何在途 `POST`/`PUT` 写入完成，再调用 `DELETE /api/sessions`；清空成功后立即丢弃当前局的已落库 `session_id` 与计数并生成新 `client_session_id`，避免旧数据重新写回，同时保持偏好设置不变。

---

## 6. 开发执行模式

本项目采用**默认串行单分支执行模式**：

1. **Stage 2（当前阶段）**：设计 Agent 交付 `ARCHITECTURE.md`、`API_CONTRACT.md`、`ACCEPTANCE.md`，经用户确认冻结。
2. **Stage 3A（后端实现）**：后端 Agent（Codex）在主分支完成 `backend/` 实现、全部 `unittest` 单测与真实 SQLite 子进程 HTTP 冒烟脚本（`backend/tests/smoke_test.py`）并全绿通过。
3. **Checkpoint Commit**：总控审阅后端产出无误后，提交后端阶段 checkpoint commit。
4. **Stage 3B（前端实现）**：前端 Agent（`product-frontend`）在主分支直接对接运行中的真实后端完成 `frontend/` 实现与联调。
5. **Stage 4 & 5（集成与独立审阅验收）**：总控组织端到端检查，独立审阅 Agent（`product-reviewer`）严格对照 `docs/ACCEPTANCE.md` 执行命令与审阅，全部通过后交付。
