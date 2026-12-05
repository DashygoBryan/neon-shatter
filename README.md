# Neon Shatter（霓虹碎晶狂潮）

一款**零外部依赖、开箱即跑**的深夜沉浸式物理解压网页小游戏。  
基于原生 **HTML5 Canvas 2D + Web Audio API** 打造 60fps 霓虹流体粒子与实时合成音效，配合 **Python 3 标准库 + SQLite** 本地后端实现个人战绩、历史纪录与视觉/音效偏好持久化。

---

## 核心特色

- **三种无缝物理破坏手势**（同一画布自然触发，无需切换工具）：
  - **点击重击（Smash）**：短按对单体晶块造成高额破甲伤害（`3 HP`），触发定向裂片、霓虹水波纹与柔和屏震。
  - **激光切割（Laser Slash）**：按住拖动快速划过晶块，渲染发光激光拖尾，轻松连切收割高连击。
  - **蓄力冲击波（Charge Shockwave）**：长按蓄力并松手释放大范围多环冲击波，清场击飞全场粒子。
- **四种不同硬度与特性的霓虹晶块**：
  - `Glass Shard`（轻脆晶片 · `1 HP`）：密集轻快，一划即碎。
  - `Prism Block`（棱镜晶块 · `2~3 HP`）：受击叠加发光裂纹折线与受击闪白。
  - `Titan Core`（重装晶核 · `4~5 HP`）：双层脉冲装甲核，碎裂时带来强屏震与华丽爆裂。
  - `Nova Core`（连锁爆破核 · `1 HP`）：击碎后引爆周边半径 `220px` 晶块，并触发 `80ms` 延迟多米诺链式引爆。
- **PVZ 式张弛波次，无 Game Over 压迫感**：
  - 按「铺垫期 → `⚡ 一大波晶块正在来袭！` 脉冲预警 → 狂潮期」无限循环推进；未击碎飘出画布的晶块静静消散，不扣血、不判负。
- **零外部素材视听体验**：
  - 3 套内置深夜霓虹主题实时切换：**赛博青粉（Cyber Cyan Pink）**、**极光紫蓝（Aurora Violet Blue）**、**熔岩琥珀（Lava Amber）**。
  - 100% Web Audio API 实时程序化合成音效（随连击五声音阶升调），零外部图片/MP3 依赖。
- **本地 SQLite 持久化**：
  - 自动记录每局最高波次、单局得分、最高连击、四类晶块与三种手势累计分布，以及主题/音量/屏震偏好设置，支持一键两步确认清空历史并保留偏好。

---

## 快速启动

### 环境要求
- **Python 3.9+**（仅使用 Python 标准库，无需安装任何第三方依赖，无需 Node.js / npm）
- 现代桌面浏览器（Chrome / Safari / Edge / Firefox）

### 单命令启动
```bash
python3 -m backend.app
```

启动后在浏览器访问：
```text
http://127.0.0.1:8000
```

### 可选环境变量
| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `HOST` | `127.0.0.1` | 监听主机地址 |
| `PORT` | `8000` | 监听端口（设为 `0` 自动分配空闲端口） |
| `DB_PATH` | `data/neon_shatter.db` | SQLite 数据库文件路径（自动建目录与建表迁移） |
| `FRONTEND_DIR` | `frontend` | 静态前端资源目录 |

例如使用自定义端口与临时数据库启动：
```bash
PORT=8010 DB_PATH=/tmp/neon_shatter.db python3 -m backend.app
```

---

## 项目结构

```text
.
├── backend/                    # Python 3.9+ 标准库后端（ThreadingHTTPServer + SQLite）
│   ├── app.py                  # 单命令启动入口
│   ├── config.py               # 环境变量配置
│   ├── db.py                   # SQLite PRAGMA、单事务 Schema v1 迁移
│   ├── repository.py           # 偏好设置、局次 CRUD 与统计聚合
│   ├── server.py               # REST API 路由与同源静态资源托管（含防路径穿越）
│   ├── validation.py           # 严格 JSON 解析与类型/范围/一致性校验
│   └── tests/
│       ├── test_api.py         # 29 项单元测试与 API 契约全覆盖测试
│       └── smoke_test.py       # 空库迁移 + 子进程 HTTP + 重启持久化真实冒烟脚本
├── frontend/                   # 原生 HTML5 / CSS3 / ES Modules 前端
│   ├── index.html
│   ├── styles/main.css
│   └── js/
│       ├── main.js             # 应用入口与串行排队同步调度器
│       ├── api.js              # 同源 REST API 客户端与白名单校验
│       ├── audio.js            # Web Audio API 实时合成音效引擎
│       ├── engine.js           # 60fps Canvas 2D 物理、加色粒子、屏震与 Combo/Fever
│       ├── entities.js         # 四类霓虹晶块、裂纹、粒子、水波纹与 Nova 电弧
│       ├── input.js            # 统一 Pointer Events 三手势状态机
│       ├── themes.js           # 三套霓虹配色主题
│       ├── ui.js               # HUD、大波预警横幅、战绩看板与设置抽屉
│       └── waveManager.js      # PVZ 式无限波次节奏调度器
└── docs/                       # 工程设计文档
    ├── BRIEF.md                # 产品创意简报
    ├── ARCHITECTURE.md         # 系统架构与数据模型
    ├── API_CONTRACT.md         # REST API 接口契约与正/反例
    └── ACCEPTANCE.md           # 编号验收标准与本机验证命令
```

---

## 测试与验证

```bash
# 运行全部 29 项后端单元测试与契约测试
python3 -m unittest discover -s backend/tests -p "test_*.py" -v

# 运行真实 SQLite 依赖与子进程重启持久化冒烟测试
python3 -m backend.tests.smoke_test
```

更多接口细节与验收项请参见 [docs/API_CONTRACT.md](docs/API_CONTRACT.md) 与 [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md)。

---

## 开发协作说明

本项目由 **Antigravity + 本地 Codex CLI** 5-Agent 工作流协同构建（灵感与总控 / 项目设计 / Codex 后端实现 / 前端实现 / 独立审阅与浏览器实机验收）。

## License

[MIT](LICENSE)
