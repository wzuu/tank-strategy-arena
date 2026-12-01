# 坦克策略竞技场

用 JSON 为坦克编写决策规则，在迷宫里自动对战。你可以先用示例打一局，观察坦克怎样躲避、追击和开火。也可以保存自己的策略版本，和另一位玩家排位，再逐局回看结果。

## 本地跑起来

使用 Node.js 24 和 npm，与项目的容器版本一致。在支持内嵌 PostgreSQL 的平台上用普通用户运行，安装时保留开发依赖和平台可选依赖。从仓库根目录执行以下命令。

```sh
cd arena
npm ci
npm run dev
```

打开 [本地竞技场](http://127.0.0.1:4173/)。开发脚本会构建资源、初始化临时 PostgreSQL 并启动 API 和排位 worker，只监听本机。无需配置登录提供方或自备数据库。体验结束后，在启动服务的终端按 **Enter**，等待命令退出。测试账号、坦克、策略和比赛记录会随临时库清除。强制结束进程可能留下临时文件，下次启动会新建数据库。

## 从练习到排位

1. **试打一局。** 在战场用示例开战，己方使用内置示例。也可以打开「策略」，填入示例、粘贴 JSON 或导入文件，再点「用这份策略练习」。单份策略最多 32 KiB，最多 24 条规则，每条最多 4 个条件。「复制规则给 AI」提供规则、可用字段与示例。
2. **观察对手。** 每次练习都会选取当前赛季胜场榜的第一辆坦克，使用它本赛季最近一次已结算排位的参赛版本。空榜时对手为内置示例。游客也能练习，界面显示对手名称和单局回放，榜首玩家的策略留在服务端。练习不计战绩。
3. **让两个账号匹配。** 本地用普通窗口登录「测试账号 A」，另用隐身窗口或独立浏览器配置文件登录「测试账号 B」。两人分别在「坦克」中创建坦克，在「策略」中「填入示例」并「保存策略版本」，再回到「坦克」选好版本，点「加入排位」。排位需要两个不同账号各自入队。
4. **查看赛果。** 排位每场打满三局，每局最多 90 秒模拟时间，按局胜数决定整场胜负。结算后侧栏更新赛季胜场榜，平局计入场次，打满 10 场可上胜率榜。榜单统计每个账号当前选作排位的坦克。参赛双方可在「回放」查看自己的对战记录，切换局次、拖动进度或调节速度。

## 构建和测试

以下命令均在 `arena/` 中运行。`npm run build` 从规则和引擎源码生成资源。`npm test` 会先自动构建，再运行引擎测试和带真实临时 PostgreSQL 的集成测试，覆盖数据库角色、匹配、结算和回放访问权限。

测试套件提供三组可选检查。按需在运行 `npm test` 的终端设置相应变量。

| 检查 | 准备和开关 |
| --- | --- |
| 桌面和移动视口 | 运行 `npx playwright install chromium`，设置 `ARENA_BROWSER_TEST=1`。已有 Chromium 时可设置 `CHROMIUM_PATH` 为可执行文件路径。 |
| 生产登录流程 | 让 `openssl` 可由命令行调用，设置 `ARENA_OIDC_TEST=1`。测试使用本机 TLS 登录提供方与测试邀请码。 |
| 数据库恢复 | 将 `PG_TOOLS` 设为包含 `pg_dump` 和 `pg_restore` 的目录，使用与测试数据库相匹配的 PostgreSQL 客户端工具。测试会把备份恢复到隔离数据库。 |

在 PowerShell 中可按以下步骤启用浏览器检查。

```powershell
npx playwright install chromium
$env:ARENA_BROWSER_TEST = '1'
npm test
```

## 代码入口

| 从哪里看 | 它负责什么 |
| --- | --- |
| [页面与交互](arena/public/) | 策略工作台、车库、榜单和回放播放器。 |
| [策略规范](arena/src/strategy-spec.mjs) | JSON Schema、示例、比赛规则与 AI 提示词的来源。 |
| [构建脚本](arena/src/build.mjs) | 组合 `src/engine-source.js` 和 `src/engine-adapter.js`，在 `public/generated/` 生成模拟引擎、校验器、规则和赛季标识。 |
| [HTTP API](arena/src/server.mjs) | 向浏览器提供页面与 API，处理登录、策略版本、练习、排队、榜单和私有回放。 |
| [排位 worker](arena/src/worker.mjs) | 调用 [匹配与结算逻辑](arena/src/ranking.mjs)，由 [模拟线程](arena/src/run-match.mjs) 执行排位并生成回放。 |
| [数据库建表脚本](arena/src/001.sql) | PostgreSQL 保存账号、策略版本、队列、比赛与回放。[迁移入口](arena/src/migrate.mjs) 初始化库，[角色授权](arena/src/roles.sql) 分开 API 和 worker 的权限。 |

## 生产部署

生产使用持久的私网 PostgreSQL、HTTPS 反向代理和 OIDC 登录。新账号首次登录需要一次性邀请码。API 与排位 worker 使用独立的低权限数据库账号，迁移和运维使用管理员账号。将实际凭据放入运行环境的密钥存储。配置项见 [API 环境变量示例](arena/.env.api.example) 和 [worker 环境变量示例](arena/.env.worker.example)，迁移、启动、升级与备份步骤见 [部署手册](arena/DEPLOYMENT.txt)。
