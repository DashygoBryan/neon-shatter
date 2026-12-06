# 验收标准与验证命令（ACCEPTANCE v2.0）— Neon Shatter: Outpost

本文档用于指导后端自测、前端联调与独立审阅 Agent（`product-reviewer`）的最终验收。所有命令均在 macOS + `Python 3.9`（零第三方依赖、无 Node.js）约束下设计，可直接在工作区 `/Users/boyuansun/Desktop/product` 运行。

---

## 1. 编号验收清单（Acceptance Criteria）

### A. 架构、平滑迁移与可扩展后端底座
- **`AC-1` 单命令同源启动与健康检查**
  - 使用 `python3 -m backend.app` 零外部依赖启动，支持 `HOST`、`PORT`、`DB_PATH`、`FRONTEND_DIR`。
  - `GET /api/health` 返回 `200 OK` 并符合 `EX-H1`（`status: "ok"`、`database: "ok"`、`schema_version: 2`）。
  - `GET /` 返回 `text/html; charset=utf-8`；`GET /js/main.js` 返回 `application/javascript; charset=utf-8`；`GET /../backend/app.py` 返回 `404`。
- **`AC-2` Schema v0/v1 → v2 单事务平滑迁移与持久化**
  - **全新空库迁移**：指向不存在的 `DB_PATH` 启动，自动在单事务内逐条 `execute()` 建表（`preferences`, `colony_resources`, `colony_facilities`, `colony_modules`, `sector_progress`, `mission_runs`）并写入初始目录行与 `PRAGMA user_version = 2`。
  - **V1 旧库无损升级**：预置包含自定义用户偏好（如 `theme = 'lava_amber'`, `volume = 0.35`）与旧 `sessions` 表的 Schema v1（`user_version = 1`）数据库文件，启动 V2 后端后平滑升至 `user_version = 2`，**原 `preferences` 数据 100% 保留**，且 V2 殖民地与出击接口正常工作。
  - **重启持久化**：执行出击结算与设施升级后重启服务进程（沿用同一 `DB_PATH`），资源余额、设施等级、星域进度、出击记录与偏好设置全部完整保留。
- **`AC-3` 高自由度行式扩展架构验证**
  - `GET /api/colony/catalog`（`EX-C1`）下发完整权威目录（1 种资源、4 类晶块、4 座设施逐级表、6 个星域关卡）。
  - 数据库不将资源、设施或关卡写死成固定列：单元测试验证 `colony_resources` 可直接插入第二资源（如 `biomass`）、`colony_facilities.state_json` 与 `colony_modules` 可存取扩展子系统 JSON 状态而不破坏现有 API。

### B. 后端 API 契约、原子扣费与防并发双花
- **`AC-4` 偏好设置兼容与严格校验**
  - 覆盖 `EX-P1`、`EX-P2` 与 `EX-E2`（枚举、布尔排整数、越界、空对象 `{}`、未知/只读字段）。
- **`AC-5` 星域出击结算、Zero-Loss Return、首通奖励幂等与解锁**
  - `EX-M1`：Sector 1 未达标撤退（`mission_energy = 84 < 160`）依然 100% 入账晶能（Zero-Loss Return），不解锁下一关。
  - `EX-M2`：Sector 1 首次达标通关（叠加 `energy_refinery Lv.1` 的 1.2x 加成得 `396`，评定 `3★`），权威发放一次性首通奖励 `120`，原子解锁 `sector_2` 并满足 `orbital_harvester` 前置条件。
  - `EX-M3`：Sector 1 重复通关（叠加 `resonance_spire Lv.1` 的 Fever 共振加成得 `357 + 14 = 371`），确认**不再重复发放首通奖励**，保留历史最高 `best_energy = 396` / `best_stars = 3`，并递增 `clear_count` 与 `attempt_count`。
  - `EX-M4`：`GET /api/missions?limit=10&sector_id=sector_1` 按 `(created_at DESC, id DESC)` 返回过滤后的列表与正确 `total`。
  - `EX-E4` 重复 `client_run_id` 返回 `409 DUPLICATE_RUN` 且绝不重复入账；`EX-E5` 未解锁关卡返回 `403 SECTOR_LOCKED`；`EX-E3` 晶块求和不等或 `fever_shattered > shattered_total` 返回 `400 VALIDATION_ERROR`。
- **`AC-6` 设施原子升级、前置/余额/满级校验与并发防双花**
  - 覆盖 `EX-F1`~`EX-F4`、`EX-E7`（`409 PREREQUISITE_NOT_MET`）、`EX-E8`（`409 INSUFFICIENT_RESOURCES`）、`EX-E9`（`409 MAX_LEVEL_REACHED`）。
  - **并发防双花测试**：在正常可获得写锁（未超出 `busy_timeout`）的本地夹具下，当晶能余额刚好足够升级 1 次（例如 `100` 晶能升级 `weapon_core` Lv.1→Lv.2），并发发起多个升级请求，在 `BEGIN IMMEDIATE` 事务保护下必须且仅有 1 个返回 `200 OK`，其余全部返回 `409 INSUFFICIENT_RESOURCES`，最终余额非负且等级精确 `+1`。
- **`AC-7` 重置殖民地存档与安全边界**
  - `EX-R1`：`POST /api/colony/reset` 清空出击记录并恢复资源、设施、星域与扩展模块至 `EX-C2` 初始态，同时 **100% 保留 `preferences`**。
  - 覆盖 `EX-E1`（含 `NaN`/`Infinity`）、`EX-E6`（`404 SECTOR_NOT_FOUND` / `FACILITY_NOT_FOUND` / `NOT_FOUND`）、`EX-E10`（`405` + `Allow` 与 `400 INVALID_QUERY`）、`EX-E11`（`> 65536` 字节 `413 PAYLOAD_TOO_LARGE` 与动作 POST 多余字段 `400 VALIDATION_ERROR`）、以及 Python 3.9 超大整数不触发 `OverflowError`。

### C. 前端星域关卡 × 殖民地养成实机体验（对齐 `BRIEF.md` v2.0）
- **`AC-8` Outpost 基地总览界面与可视化成长**
  - 进入应用即展示外星殖民地前哨站（`Outpost Hub`），已彻底移除旧无尽模式。
  - 顶部显示晶能余额、殖民地等级与总星数；动态渲染 6 张星域卡片（初始仅 Sector 1 解锁，2~6 显示锁定）与 4 座殖民地设施卡片（含等级、效果说明、费用与前置提示）。
  - 升级设施后，按钮立即同步后端最新状态，资源扣减，且基地背景前哨站 Canvas 视觉同步点亮对应建筑与能源光效。
- **`AC-9` 6 关星域节奏、四类晶块与晶能微粒采集手感**
  - 进入已解锁星域后，严格按单关 4 阶段推进：`calm` → 霓虹脉冲横幅 **「⚡ 一大波矿脉晶块正在来袭！」**（`warning`）→ `surge` → `cooldown` → 自动弹出结算浮层。
  - 同一画布无缝触发 Smash / Laser Slash / Charge Shockwave 三种手势，无模式切换按钮；4 类晶块（`glass_shard`, `prism_block`, `titan_core`, `nova_core`）按关卡硬度缩放，击碎时除爆裂粒子与水波纹外，爆出发光「晶能微粒」飞向顶部能源槽并实时推进 1★/2★/3★ 配额进度条。
  - 无扣血、无 Game Over；随时可点击「重开本关」或「撤退带回」（撤退同样结算并带回已收集晶能）。
- **`AC-10` 4 座设施实战生效（含攻击力加成与轨道自动采集激光）**
  - 升级 `weapon_core` 后，所有手势伤害明显提升（可更快击碎高硬度棱镜与重装晶核）。
  - 升级 `energy_refinery` 后，单局结算晶能按倍率提升。
  - 升级 `resonance_spire` 后，连击窗口延长且 Fever 状态触发额外得分与晶能共振加成。
  - 通关 Sector 1 并建造 `orbital_harvester`（Lv.>=1）后，再次出击时战场中周期性自动从基地轨道向下发射霓虹激光束锁定打击场内晶块（伴随轨道光束特效与专属合成音效）。
- **`AC-11` 完整前后端持久化闭环与存档重置**
  - 浏览器完成「出击 Sector 1 达标通关 → 返回基地升级设施 → 刷新页面（Cmd+R）」闭环：晶能余额、设施等级、前哨站建筑点亮态、Sector 2 解锁态、Sector 1 星级、近期出击记录与主题/音效偏好全部从真实 SQLite 后端恢复。
  - 点击「重置殖民地存档」并确认后，进度与资源归零回初始态，刷新后保持重置结果，且配色与音效偏好不变。
- **`AC-12` 范围边界与零外部依赖校验**
  - 页面内无任何文本输入框（`<input type="text">` / `<textarea>`）、情绪标签、账号登录、扣血/Game Over 惩罚或外部 `http(s)://` CDN 脚本/样式资源。

---

## 2. 本机可执行验证命令

以下命令均在工作区根目录执行：
```bash
cd /Users/boyuansun/Desktop/product
```

### 2.1 后端单元测试（`unittest`）
覆盖 `catalog.py` 纯函数、Schema 0→2 与 1→2 迁移、行式扩展表兼容性、多线程并发防双花以及 `API_CONTRACT.md` 全部正/反例（`EX-H1`, `EX-P1`~`EX-P2`, `EX-C1`~`EX-C2`, `EX-M1`~`EX-M4`, `EX-F1`~`EX-F4`, `EX-R1`, `EX-E1`~`EX-E11`）：

```bash
python3 -m unittest discover -s backend/tests -p "test_*.py" -v
```
- **预期结果**：全部用例 `OK`，退出码 `0`。

### 2.2 后端真实 SQLite 依赖冒烟测试
`backend/tests/smoke_test.py` 必须独立完成以下真实链路：
1. **链路 A（全新空库）**：在临时目录创建空 `DB_PATH`，启动真实子进程 `python3 -m backend.app`（隔离空闲 `PORT`），通过真实 HTTP 顺序跑通 `EX-H1`、`EX-P1`、`EX-P2`、`EX-C1`、`EX-C2`、前置与锁关反例（`EX-E5`, `EX-E7`）、主线演进链 `EX-M1` → `EX-F1` → `EX-E8`（此时余额恰好为 `4`，验证 `available=4, shortfall=96`）→ `EX-M2` → `EX-F2` → `EX-F3` → `EX-F4` → `EX-M3` → `EX-M4`、以及其余反例（`EX-E1`~`EX-E4`, `EX-E6`, `EX-E10`, `EX-E11`；注：`EX-E9` 满级场景由 `test_api.py` 独立夹具验证）。
2. **重启持久化验证**：终止并重启子进程（沿用同一 `DB_PATH`），验证 `GET /api/colony/state` 仍保留 `colony_level == 5`、`energy.amount == 561`、`sector_2.unlocked == true` 及 `GET /api/preferences` 的 `EX-P2` 设置。
3. **重置验证**：执行 `EX-R1`（`POST /api/colony/reset`），验证殖民地恢复初始态、出击记录清空且偏好保留。
4. **链路 B（V1 旧库平滑升级）**：在第二个临时路径构造一个真实 Schema v1（`user_version = 1`、自定义 `preferences`、`sessions` 含旧数据）数据库，启动真实子进程，验证 `GET /api/health` 返回 `schema_version == 2`、旧 `preferences` 完整保留且 `GET /api/colony/state` 返回完整初始殖民地状态。
5. 优雅关闭所有子进程并清理临时数据库。

执行命令：
```bash
python3 -m backend.tests.smoke_test
```
- **预期结果**：输出全部阶段通过日志，退出码 `0`。

### 2.3 前端静态完整性与零外部依赖校验（纯 Python，无 Node 环境）
```bash
python3 - <<'PY'
from pathlib import Path
import re

root = Path("frontend")
required = [
    root / "index.html",
    root / "styles/main.css",
    root / "js/main.js",
    root / "js/api.js",
    root / "js/themes.js",
    root / "js/audio.js",
    root / "js/input.js",
    root / "js/entities.js",
    root / "js/sectorRunner.js",
    root / "js/engine.js",
    root / "js/outpostCanvas.js",
    root / "js/ui.js",
]
missing = [str(p) for p in required if not p.is_file()]
assert not missing, f"Missing frontend files: {missing}"

html = (root / "index.html").read_text(encoding="utf-8")
assert not re.search(r'<textarea\b|<input[^>]+type=["\']text["\']', html, re.I), "Found forbidden text input in index.html"
assert not re.search(r'(?:src|href)=["\']https?://', html, re.I), "Found forbidden external CDN asset in index.html"

import_re = re.compile(r'''import\s+(?:[^'"]+?\s+from\s+)?['"](\.[^'"]+)['"]''')
for js_file in sorted((root / "js").glob("*.js")):
    src = js_file.read_text(encoding="utf-8")
    for rel in import_re.findall(src):
        target = (js_file.parent / rel).resolve()
        assert target.is_file(), f"Broken ES module import in {js_file}: {rel}"

print("Frontend V2 static integrity check PASSED.")
PY
```
- **预期结果**：输出 `Frontend V2 static integrity check PASSED.`，退出码 `0`。

### 2.4 端到端真实联调启动与浏览器验收步骤

#### 步骤 1：启动隔离数据库与端口的真实同源服务
```bash
rm -f /tmp/neon_outpost_e2e.db /tmp/neon_outpost_e2e.db-wal /tmp/neon_outpost_e2e.db-shm
DB_PATH=/tmp/neon_outpost_e2e.db PORT=8020 python3 -m backend.app
```

#### 步骤 2：在另一终端核验静态 MIME、路径安全与核心 V2 API
```bash
curl -sS -i http://127.0.0.1:8020/api/health | head -n 12
curl -sS http://127.0.0.1:8020/api/colony/catalog | python3 -c "import sys,json; d=json.load(sys.stdin); print('catalog:', len(d['resources']), len(d['facilities']), len(d['sectors']), len(d['crystals']))"
curl -sS http://127.0.0.1:8020/api/colony/state | python3 -c "import sys,json; d=json.load(sys.stdin); print('state:', d['colony_level'], d['resources']['energy']['amount'], d['sectors'][0]['unlocked'])"
curl -sS -I http://127.0.0.1:8020/ | grep -i "content-type"
curl -sS -I http://127.0.0.1:8020/js/main.js | grep -i "content-type"
curl -sS -o /dev/null -w "traversal_status=%{http_code}\n" --path-as-is http://127.0.0.1:8020/../backend/app.py
```
- **预期输出**：
  - `/api/health` 返回 `200 OK` 与 `schema_version: 2`。
  - `catalog: 1 4 6 4`
  - `state: 1 0 True`
  - `/` 为 `text/html; charset=utf-8`，`/js/main.js` 为 `application/javascript; charset=utf-8`，`traversal_status=404`。

#### 步骤 3：浏览器实机交互验收（访问 `http://127.0.0.1:8020`）
打开浏览器与 DevTools（Console & Network），逐项核验：
1. **无报错加载 Outpost Hub（`AC-8`）**：进入基地总览界面，Console 零报错、Network 无失败请求；确认前哨站背景画布动态渲染、6 个星域仅 `Sector 1` 解锁、4 座设施显示清晰（`orbital_harvester` 提示需先通关 Sector 1）。
2. **Sector 1 采掘与结算（`AC-9`）**：点击进入 Sector 1，验证三手势无缝触发、四类晶块碎裂与飞向顶部能源槽的晶能微粒、铺垫 → 「⚡ 一大波矿脉晶块正在来袭！」→ 狂潮 → 收尾自动结算，达标后弹出结算浮层显示星级、首通奖励与 Sector 2 解锁提示；同时验证中途点击「撤退带回」亦能 100% 保留已收集晶能。
3. **殖民地建设与实战成长（`AC-8`, `AC-10`）**：返回基地，消耗晶能升级 `weapon_core`、`energy_refinery` 与建造 `orbital_harvester`（Lv.1），观察基地前哨站建筑实时点亮演化；进入 Sector 2 确认伤害提升且轨道采集激光每隔数秒自动从上方发射光束切割晶块。
4. **刷新持久化、主题切换与重置存档（`AC-11`, `AC-12`）**：切换配色主题/音量并刷新页面（Cmd+R），验证偏好与全部殖民地进度从 SQLite 完整恢复；点击「重置殖民地存档」确认后进度归零而主题偏好保持不变。
