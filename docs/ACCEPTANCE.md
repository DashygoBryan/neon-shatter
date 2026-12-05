# 验收标准与验证命令（ACCEPTANCE）— Neon Shatter（霓虹碎晶狂潮）

本文档用于指导后端自测、前端联调与独立审阅 Agent（`product-reviewer`）的最终验收。所有命令均已在 macOS + `Python 3.9`（无 Node.js）约束下设计，可直接在本机工作区 `/Users/boyuansun/Desktop/product` 执行。

---

## 1. 编号验收清单（Acceptance Criteria）

### A. 后端架构、迁移与同源托管
- **`AC-1` 单命令启动与同源托管**
  - 使用 `python3 -m backend.app` 零外部依赖启动，支持环境变量 `HOST`、`PORT`、`DB_PATH`、`FRONTEND_DIR`。
  - `GET /api/health` 返回 `200 OK`，结构完全符合 `API_CONTRACT.md` 中的 `EX-H1`（含 `status: "ok"`、`database: "ok"`、`schema_version: 1`）。
  - `GET /` 返回 `200 OK` 且 `Content-Type` 为 `text/html; charset=utf-8`；`GET /js/main.js` 返回 `200 OK` 且 `Content-Type` 为 `application/javascript; charset=utf-8`。
- **`AC-2` SQLite 空库自动迁移与重启持久化**
  - 指向全新不存在的 `DB_PATH` 启动时，后端自动创建父目录、建表（`preferences`、`sessions`）、创建索引、写入 `PRAGMA user_version = 1` 与默认偏好行。
  - 写入偏好与局次后停止并重启服务进程（使用同一 `DB_PATH`），此前写入的数据完整保留且可被查询。

### B. 后端 API 契约正/反例校验
- **`AC-3` 偏好设置读写与校验**
  - 冷启动 `GET /api/preferences` 符合 `EX-P1`。
  - `PUT /api/preferences` 支持全量与局部更新，符合 `EX-P2` 且再次读取返回最新值。
  - 非法枚举、布尔传整数、音量/屏震越界、空对象 `{}` 或未知字段均返回 `400 VALIDATION_ERROR`（符合 `EX-E2`）。
- **`AC-4` 游玩局次创建、更新与防重幂等**
  - `POST /api/sessions` 创建局次返回 `201 Created`（符合 `EX-S1`、`EX-S3`）。
  - `PUT /api/sessions/{id}` 原地更新最新战绩快照返回 `200 OK`，并保持 `id`、`client_session_id`、`played_date`、`created_at` 不变（符合 `EX-S2`）。
  - 非法 JSON 返回 `400 INVALID_JSON`（`EX-E1`）；字段缺失/越界/晶块分类之和不等于 `shattered_total` 返回 `400 VALIDATION_ERROR`（`EX-E3`）。
  - 使用同一 `client_session_id` 再次 `POST /api/sessions` 返回 `409 DUPLICATE_SESSION`（`EX-E4`）。
- **`AC-5` 近期局次、个人纪录聚合与清空历史**
  - 在写入 `EX-S1` → `EX-S2` → `EX-S3` 后，`GET /api/sessions?limit=10` 按创建时间倒序返回 2 局记录（`EX-S4`），`GET /api/sessions/1` 返回单局详情。
  - `GET /api/stats/summary` 精确聚合 `total_sessions: 2`、`total_shattered: 144`、`today_shattered: 144`、`best_score: 48600`、`best_combo: 42`、`best_wave: 5` 及四类晶块与三种手势累计总数（`EX-S5`）。
  - `GET /api/sessions?limit=0` / `limit=abc` / `limit=100` 返回 `400 INVALID_QUERY`（`EX-E7`）。
  - `DELETE /api/sessions` 返回 `{"deleted_count": 2}`（`EX-S6`）；随后 `GET /api/stats/summary` 统计全部归零，而 `GET /api/preferences` 仍保留之前保存的用户偏好设置。
- **`AC-6` 未知路径、方法不允许与安全边界**
  - `GET /api/sessions/99999`、`PUT /api/sessions/99999` 返回 `404 SESSION_NOT_FOUND`；`GET /api/unknown` 返回 `404 NOT_FOUND`（`EX-E5`）。
  - `DELETE /api/preferences`、`POST /api/health` 返回 `405 METHOD_NOT_ALLOWED` 且附带正确的 `Allow` 响应头（`EX-E6`）。
  - 静态文件请求尝试目录穿越（如 `GET /../backend/app.py`）返回 `404`，绝不泄露后端源码或数据库文件。

### C. 前端核心玩法、解压手感与视听体验（对齐 `BRIEF.md`）
- **`AC-7` 三种无缝物理破坏手势（同一画布自然触发）**
  - 无需切换任何模式按钮即可在画布内完成：
    1. **短按点击「重击砸碎」（Smash）**：命中晶块产生高额伤害（`3 HP`）、击碎闪光、定向裂片、霓虹水波纹与屏震。
    2. **按住拖动「激光切割」（Laser Slash）**：渲染发光激光拖尾，一划秒碎轻脆晶片并削减棱镜/重装晶核耐久。
    3. **长按松开「蓄力冲击波」（Charge Shockwave）**：长按显示收束能量环并伴随递增蓄力音，松开释放大范围冲击波轰碎半径内晶块并击飞粒子。
- **`AC-8` 四种霓虹晶块材质与特性**
  - `glass_shard`（1 HP）：轻脆密集、一划即碎。
  - `prism_block`（2~3 HP）：受击时在晶面叠加发光裂纹与火花反馈。
  - `titan_core`（4~5 HP）：高硬度大体型，碎裂时触发强屏震与华丽爆裂。
  - `nova_core`（1 HP）：脉动发光晶核，击碎后自动触发范围多米诺连锁引爆。
- **`AC-9` PVZ 式波次节奏与无压迫循环**
  - 每波具备清晰三阶段：**铺垫期（Calm）** → 屏幕中央弹出霓虹脉冲横幅 **「⚡ 一大波晶块正在来袭！」**（Warning + 低频提示音） → **狂潮期（Surge）** → 推进至下一波（Wave 2, 3...）。
  - 未击碎飘出画布的晶块静静消散，**无扣血、无 Game Over 失败弹窗**；HUD 提供随时可用的「新一轮」按钮。
- **`AC-10` 深夜视听反馈、主题切换与零外部素材音效**
  - 深空暗底 + 微弱星尘 + 加色光晕粒子 + 连击（Combo）倍率升温 + 高连击（`>= 12`）屏幕边缘 Fever 霓虹脉冲。
  - Web Audio API 实时合成碎裂音（随连击升调）、重击低音、激光划声、蓄力嗡鸣与大波预警音，支持静音开关、音量滑块与屏震强度滑块即时生效。
  - 支持在「赛博青粉 / 极光紫蓝 / 熔岩琥珀」三套配色主题间实时切换。

### D. 端到端联调与范围边界
- **`AC-11` 真实前后端持久化闭环**
  - 浏览器游玩并触发战绩同步（完成至少 1 波狂潮或点击「新一轮」），同时修改配色/音量偏好；刷新浏览器页面后，偏好设置、个人纪录（累计击碎、今日击碎、最高连击、最高波次、最高分）与近期局次列表均从真实 SQLite 后端完整恢复。
  - 在看板点击「清空历史」后，历史统计与近期列表归零，刷新后保持为空，且配色与音效偏好保留不变。
- **`AC-12` 范围边界严格遵守（Out of Scope 检查）**
  - 页面内**不存在**任何文本输入框（`<input type="text">` / `<textarea>`）或情绪标签选择器。
  - 不存在账号登录、扣血/Game Over 惩罚、第三方 CDN 外链或外部音频/图片资源依赖。

---

## 2. 本机可执行验证命令

以下命令均在工作区根目录执行：
```bash
cd /Users/boyuansun/Desktop/product
```

### 2.1 后端单元测试（`unittest`）
覆盖数据校验、SQLite 迁移、偏好设置、局次 CRUD、统计聚合以及 `API_CONTRACT.md` 全部正/反例（`EX-H1`, `EX-P1`~`EX-P2`, `EX-S1`~`EX-S6`, `EX-E1`~`EX-E7`）：

```bash
python3 -m unittest discover -s backend/tests -p "test_*.py" -v
```
- **预期结果**：所有测试用例 `OK`，退出码 `0`。

### 2.2 后端真实 SQLite 依赖冒烟测试
`backend/tests/smoke_test.py` 必须独立完成以下真实链路：
1. 在临时目录创建全新的空 `DB_PATH`（确保从零空库开始迁移）。
2. 启动真实子进程 `python3 -m backend.app`（使用隔离的空闲 `PORT` 与临时 `DB_PATH`）。
3. 通过真实 HTTP 请求依次验证：`EX-H1`、`EX-P1`、`EX-P2`、`EX-S1`、`EX-S2`、`EX-S3`、`EX-S4`、`EX-S5`、反例 `EX-E1`~`EX-E7`（时间戳与日期校验格式及 `updated_at >= created_at` 等不变量，并在同一服务器本地日期下核验 `today_shattered == 144`，不依赖写死的固定日期字面量）。
4. 终止并重启子进程（沿用同一 `DB_PATH`），验证 `GET /api/preferences` 与 `GET /api/stats/summary` 重启持久化未丢失。
5. 执行 `EX-S6`（`DELETE /api/sessions`），确认统计归零且偏好保留。
6. 优雅关闭子进程并清理临时数据库文件。

执行命令：
```bash
python3 -m backend.tests.smoke_test
```
- **预期结果**：打印各步骤校验通过日志，退出码 `0`。

### 2.3 前端静态与零外部依赖校验（无 Node 环境，纯 Python 执行）
检查前端入口文件、样式文件、ES Modules 相对 `import` 路径完整性，并验证不包含外部 `http(s)://` CDN 脚本/样式与违禁文本输入控件：

```bash
python3 - <<'PY'
from pathlib import Path
import re, sys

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
    root / "js/waveManager.js",
    root / "js/engine.js",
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

print("Frontend static integrity check PASSED.")
PY
```
- **预期结果**：输出 `Frontend static integrity check PASSED.`，退出码 `0`。

### 2.4 端到端真实联调启动与验证步骤

#### 步骤 1：启动隔离数据库与端口的真实同源服务
```bash
rm -f /tmp/neon_shatter_e2e.db /tmp/neon_shatter_e2e.db-wal /tmp/neon_shatter_e2e.db-shm
DB_PATH=/tmp/neon_shatter_e2e.db PORT=8010 python3 -m backend.app
```

#### 步骤 2：在另一终端验证静态资源 MIME、路径安全与 API 连通性
```bash
curl -sS -i http://127.0.0.1:8010/api/health | head -n 12
curl -sS -I http://127.0.0.1:8010/ | grep -i "content-type"
curl -sS -I http://127.0.0.1:8010/js/main.js | grep -i "content-type"
curl -sS -o /dev/null -w "traversal_status=%{http_code}\n" --path-as-is http://127.0.0.1:8010/../backend/app.py
```
- **预期结果**：
  - `/api/health` 返回 `200 OK` 与 `application/json; charset=utf-8`。
  - `/` 返回 `text/html; charset=utf-8`。
  - `/js/main.js` 返回 `application/javascript; charset=utf-8`。
  - `traversal_status=404`。

#### 步骤 3：浏览器实机交互验收（访问 `http://127.0.0.1:8010`）
打开浏览器与 DevTools（Console & Network 面板），逐项核验：
1. **无报错加载**：页面瞬间进入深夜霓虹画布，Console 无任何 JS 错误，Network 无 `4xx`/`5xx` 失败请求。
2. **三种手势验证（`AC-7`）**：
   - 短按点击晶块 → 触发 Smash 重击闪光、水波纹与屏震。
   - 按住鼠标快速划过一排晶块 → 出现发光激光拖尾并连续切碎。
   - 长按不动出现收束蓄力环与低频蓄力音，松开 → 释放大范围霓虹冲击波清屏。
3. **四类晶块与波次节奏（`AC-8`, `AC-9`）**：
   - 观察铺垫期后出现 **「⚡ 一大波晶块正在来袭！」** 霓虹脉冲预警横幅并进入狂潮期。
   - 验证棱镜晶块受击裂纹、重装晶核强屏震爆裂、连锁爆破核（Nova Core）触发范围多米诺引爆。
   - 放任晶块飘出屏幕，确认静静消散且无扣血/无 Game Over。
4. **偏好设置、战绩持久化与清空历史（`AC-10`, `AC-11`, `AC-12`）**：
   - 切换配色主题（赛博青粉 / 极光紫蓝 / 熔岩琥珀）、调节音量与屏震、切换静音。
   - 点击「新一轮」或等待第 1 波结束，打开战绩看板确认数据已写入；刷新页面（Cmd+R）确认主题/音效偏好、累计与今日击碎数、最高连击/波次/得分与近期局次全部从后端恢复。
   - 点击「清空历史」，确认战绩归零、刷新后仍为空、而偏好主题保持不变。
