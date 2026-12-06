# Neon Shatter: Outpost（霓虹碎晶：外星殖民）

一款**零外部依赖、开箱即跑**的「星域采掘 × 外星殖民地局外养成」网页小游戏（V2.0）。  
在深夜霓虹物理场中，用三种无缝手势击碎不同硬度的能量晶块、收集晶能带回外星前哨站，建设升级殖民地设施与武器火力，向更深层的星域矿脉进发！

---

## 核心玩法与特色

### 1. 体系化星域关卡（Sector 1 ~ Sector 6）
- **固定节奏、有张有弛**：每关约 `45~60` 秒，按 **铺垫采掘 → `⚡ 一大波矿脉晶块正在来袭！` 脉冲预警 → 狂潮爆发 → 结算** 推进。
- **Zero-Loss Return（零挫败养成闭环）**：达到本关晶能配额即通关（评 1~3 星），解锁下一星域并获一次性首通奖励；**即使未达标或主动撤退，本局采集的晶能依然 100% 带回殖民地用于升级**，无扣血、无 Game Over。
- **三种无缝破坏手势**（同一画布内自然触发，无需切换工具）：
  - **短按重击（Smash）**：单体高额破甲，对高硬度棱镜与重装晶核特效显著；
  - **拖动激光切割（Laser Slash）**：发光激光刀光连切轻脆晶片与爆破核，轻松叠高连击；
  - **长按蓄力冲击波（Charge Shockwave）**：蓄力松手释放大范围多环冲击波，清场轰飞全场粒子。
- **四种不同硬度晶块（注册表数据驱动）**：`Glass Shard`（轻脆晶片）、`Prism Block`（渐进发光裂纹棱镜）、`Titan Core`（双层脉冲重装晶核）、`Nova Core`（多米诺链式爆破核），击碎后爆出发光晶能微粒飞向顶部能源槽。

### 2. 外星殖民地局外养成（2.5D 等距六边形可交互基地 + 星轨航图）
- **沉浸式 2.5D 等距六边形外星基地（`outpostCanvas.js`）**：告别静态仪表盘卡片，90%+ 屏幕展现悬浮在深空星云中的 23 块立体六角外星前哨岛——**直接点击基地上的 3D 建筑**即可检视与建造/升级（升级瞬间触发建造激光柱 + 等距冲击光环 + 火星粒子，并实时进化建筑外观与地面能量导管），点击南侧**星舰发射台**（或底部胶囊）展开可视化**星轨航图**选关出击；东南侧预先留出 3 块带温室嫩芽剪影的**生态预留区**，静待后续外星作物种植系统上线。
- **4 座核心殖民地设施（每座 Lv.5，后端权威原子校验）**：
  - **武器能源核心（`weapon_core`）**：全面提升三种手势的基础攻击力；
  - **晶能熔炉（`energy_refinery`）**：提升每次击碎晶块的晶能转化倍率；
  - **共振放大塔（`resonance_spire`）**：延长连击窗口并强化 Fever 共振得分与晶能加成；
  - **轨道采集阵列（`orbital_harvester`）**：通关 Sector 1 解锁后，关卡中定时从顶部轨道发射高能霓虹激光自动锁定切割晶块。
- **高自由度可扩展殖民地后端架构（SQLite Schema v2）**：
  - 采用**行式多资源账本（`colony_resources`）+ 行式设施表含自定义状态槽（`colony_facilities.state_json`）+ 通用子系统状态槽（`colony_modules`）+ 后端权威目录（`backend/catalog.py`）**，方便未来零改表引入外星农田作物种植（`biomass`）、新设施、新晶块与 Boss 战（详见 [TODO.md](TODO.md)）。
  - 支持从 V1 数据库无损平滑迁移至 Schema v2，保留原有视觉与音效偏好。

### 3. 零外部素材视听体验
- 3 套内置深夜霓虹主题实时切换：**赛博青粉**、**极光紫蓝**、**熔岩琥珀**。
- 100% 原生 Web Audio API 实时程序化合成音效（碎裂升调、重击低音、激光划鸣、蓄力嗡鸣、轨道激光、晶能入槽、设施升级与大波预警音）。

---

## 快速启动

### 环境要求
- **Python 3.9+**（纯标准库，零第三方依赖，无需 Node.js / npm）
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
| `DB_PATH` | `data/neon_shatter.db` | SQLite 数据库文件路径（自动建目录与 Schema v2 迁移） |
| `FRONTEND_DIR` | `frontend` | 静态前端资源目录 |

---

## 项目结构

```text
.
├── backend/                    # Python 3.9+ 标准库后端（ThreadingHTTPServer + SQLite Schema v2）
│   ├── app.py                  # 单命令启动入口
│   ├── catalog.py              # 权威目录（资源、晶块、设施逐级费用与效果、6 星域及纯整数结算公式）
│   ├── config.py               # 环境变量配置
│   ├── db.py                   # SQLite PRAGMA、单事务 0/1 -> 2 无损迁移与目录幂等种子对齐
│   ├── repository.py           # 原子升级防双花、出击结算、多资源账本、colony_modules 扩展原语
│   ├── server.py               # 9 个 V2 REST API 端点与同源静态资源托管（含防路径穿越）
│   ├── validation.py           # Python 3.9 严格 JSON 解析与类型/范围/一致性校验
│   └── tests/
│       ├── test_api.py         # 28 项单元测试、并发防双花与 V2 契约全覆盖测试
│       └── smoke_test.py       # 双链路真实子进程冒烟（全新空库 + V1 旧库平滑升 v2）
├── frontend/                   # 原生 HTML5 / CSS3 / ES Modules 前端
│   ├── index.html
│   ├── styles/main.css
│   └── js/
│       ├── main.js             # Outpost Hub <-> Sector Mission 主状态机与后端同步
│       ├── api.js              # 9 个 V2 REST API 客户端与纯整数晶能预览
│       ├── audio.js            # Web Audio API 实时合成音效引擎
│       ├── engine.js           # 60fps Canvas 2D 战场物理、晶能微粒与轨道自动激光
│       ├── entities.js         # CrystalRegistry 晶块注册表、EnergyOrb 与 OrbitalBeam
│       ├── input.js            # 统一 Pointer Events 三手势状态机
│       ├── outpostCanvas.js    # 外星殖民地前哨站动态可视化成长画布
│       ├── sectorRunner.js     # 单关 4 阶段（calm -> warning -> surge -> cooldown）调度器
│       ├── themes.js           # 三套霓虹配色主题
│       └── ui.js               # 目录驱动基地视图、战场 HUD、结算浮层与抽屉
├── docs/                       # 工程设计文档（V2.0）
│   ├── BRIEF.md
│   ├── ARCHITECTURE.md
│   ├── API_CONTRACT.md
│   └── ACCEPTANCE.md
└── TODO.md                     # 后续扩展路线图（外星作物种植、护盾/金晶、母晶 Boss 等）
```

---

## 测试与验证

```bash
# 运行全部 28 项后端单元测试、迁移与并发防双花测试
python3 -m unittest discover -s backend/tests -p "test_*.py" -v

# 运行双链路真实 SQLite 子进程冒烟测试（空库重启重置 + V1 旧库无损升 v2）
python3 -m backend.tests.smoke_test
```

更多接口细节与验收清单参见 [docs/API_CONTRACT.md](docs/API_CONTRACT.md) 与 [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md)。

---

## 开发协作说明

本项目由 **Antigravity + 本地 Codex CLI** 5-Agent 工作流协同迭代构建（开源工作流插件见 [DashygoBryan/antigravity-codex-workflow](https://github.com/DashygoBryan/antigravity-codex-workflow)）。

## License

[MIT](LICENSE)
