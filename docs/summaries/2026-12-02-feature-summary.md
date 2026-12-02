# 坦克策略竞技场 功能与已实现能力总结

整理日期：2026-12-02。依据：分支 `codex/issue-32-layout-redesign`（HEAD 749ce22）的实际代码、19 个数据库迁移、测试与部署配置，不引用 PROGRESS.md 中的计划条目当作已完成事实。

范围说明：第 11 节的前端页面结构描述的是上述布局分支的草稿实现（PR #35），尚未合并、未部署。main 上的前端仍为 PR #34 的四页结构，`arena/public/style.css` 约 347 行，且没有「练习十局」按钮。除第 11 节外，其余章节（引擎、策略语言、账号、排位、数据与运维等）在 main 上同样成立。

## 1. 项目定位

玩家用 JSON 写"声明式策略"，指挥坦克在 11×7 迷宫里自动三人混战。玩家不写代码，只写"什么时候做什么"的规则表；策略提交后由服务端引擎确定性回放，排位积分按赛季结算。AI 可通过统一密钥读取个人战绩、后台试跑候选、经授权提交最终版本。

## 2. 玩法与规则（已实现）

- 战场：11×7 格迷宫，连通迷宫，含弯道、岔路和战术环路；画布 836×532，物理 60 tick/s，回放 20 Hz。
- 数值：坦克速度 105、子弹速度 175、开火冷却 1.1 秒、出生护盾 1.5 秒、子弹存活 8 秒、同屏最多 4 发、允许自伤、单局 90 秒。
- 胜负：唯一存活者立即获胜；同 tick 淘汰并列，稍晚淘汰者名次靠前。
- 据点：第 60 秒激活，三方出生位均可到达；仅一名存活者在圈内时累计，独占满 5 秒获胜；空点或多人争夺暂停累计；90 秒未决时优先判据点，仍存活者并列第一。
- 道具：每 6.5 秒刷新，存在 10 秒后消失；四种特殊武器 shotgun（散弹）、laser（激光）、missile（追踪弹，三人局锁定发射时的目标槽位）、gatling（机枪），另有普通炮 normal。
- 三人赛制：每场 3 局，共用地图、据点和出生格，三方按 ABC / BCA / CAB 轮换出生位；每局与另两人分别比较名次，领先 +1、并列 0、落后 −1；三局净分之和决定整场名次与积分变化。

## 3. 策略语言（已实现）

- 格式：JSON，≤32 KiB，≤24 条规则，每条 ≤4 个条件；规则顺序匹配，全中则执行 `do`，否则 `fallback`。
- 规则版本：`tank-ranked-v2`（当前），兼容 `tank-ranked-v1`（旧格式仅有 move/shoot）。
- 条件运算符：布尔与枚举仅 `eq`；数值 `eq` / `lte` / `gte`；无目标或道具时数值缺失，所有比较为假。
- 感知字段（约 30 个）：距离与视线（enemyDistancePx、enemyVisible、enemyPathCells、directShot、bounceShot、shotOpportunity）、威胁（incomingImpactMs、forwardRisk/reverseRisk/holdRisk）、己方状态（cooldownMs、ammo、weapon、shielded）、时间（noEngagementMs、noProgressMs、remainingMs）、地形（exits、deadEnd、coverNearby、junctionNearby）、道具（powerupType、powerupEtaMs、powerupExpiresMs、enemyPowerupEtaMs）、据点（objectiveActive、objectiveState、ownCaptureMs、enemyCaptureMs、objectiveEtaMs、enemyObjectiveEtaMs）。
- 三人专属：`target`（nearest / other1 / other2）可按条件选择敌方；动作可选 `moveTarget`、`aimTarget`；开火跟随瞄准对象。
- 动作：12 种移动 pursue / retreat / evade / collect / hold / flank / cover / seekBounce / junction / capture / guard / contest；shoot 为 safe 或 never；aim 为 movement / enemy / junction / bounce；另有 minDurationMs（0–5000）、interruptOnThreat、powerup。
- 机动配点 `mobility`：forward / reverse / turn 各 90–115 整数且合计 300，省略即 100/100/100，对战开始时锁定。
- 校验：Ajv 2020 严格 Schema 编译为独立 ESM 校验器，前后端共用；`mobility` 合计由附加校验实现；错误信息由 `public/strategy-error.mjs` 翻译成中文路径提示。

## 4. 引擎与确定性（已实现）

- 单一 `src/engine-source.js`（约 4200 行）经 `src/build.mjs` 注入适配层（arena-map / arena-grid / arena-decisions / engine-adapter），生成 `public/generated/engine.mjs`。
- 同一份源码派生出历史执行器：`engine-v1.mjs`、`engine-duel-v2.mjs`，用 pinned 哈希保证旧回放可原样重放；`release.mjs` 记录当前与 5 个历史引擎版本。
- 构建时按物理+规则+Schema 计算 sha256 作为引擎版本号；物理未变时复用固定版本串，避免赛季漂移。
- 随机数在无头环境替换为 `arenaRandom`，保证同种子可复现；回放事件捕获（击杀、闪避、拾取、开火、反弹）在构建时注入。
- 排位/练习/试跑一律在 `worker_threads` 中执行，128 MiB 堆上限、30 秒超时，不阻塞 HTTP 与排位主循环。

## 5. 账号与鉴权（已实现）

- Google OIDC 授权码 + PKCE(S256) + state + nonce；`__Host-` 前缀、HttpOnly、SameSite=Lax、Secure Cookie；会话 12 小时。
- 邀请码登录：32 字节随机码，摘要入库，签发 7 天内可反复登录同一独立账号；并发首用由行锁串行化；已用于旧 Google 注册流程的码不再授予访问。
- 本地开发：`ARENA_DEV=1` 下三个测试账号 A/B/C 一键登录，生产环境硬性禁用。
- 限流：登录尝试按来源 IP 15 次/分；写操作按账号 30 次/分；练习、回放、试跑各有独立桶；登出不受登录限流影响。
- 安全头：CSP（无 inline、无 object、frame-ancestors none）、nosniff、no-referrer、CORP、生产 HSTS；请求体 ≤96 KiB；JSON 严格 UTF-8；同源校验。

## 6. 个人 AI 密钥体系（已实现）

- 统一密钥 `tsa_ai_` 前缀，由 `HMAC-SHA256(AI_KEY_SECRET, user + nonce)` 派生，数据库只存 nonce 与摘要，因此可在重启/恢复后复现同一把钥匙。
- 三档权限：历史读取（默认）、草稿上传（旧）、正式提交（`can_submit`，仅"主动复制新版提示词"后开启）。
- 旧版 `tsa_hist_` / `tsa_upload_` 凭据保留原用途与期限，只能查询/撤销，不再签发；替换或撤销会一次清空统一密钥与全部旧授权。
- 邀请码账号的密钥随邀请码到期；Google 账号无固定到期日。
- 工作台高级设置提供：复制提示词、复制当前密钥、替换密钥、撤销全部密钥，并显示签发与到期时间。

## 7. AI 协作与后台试跑（已实现）

- `GET /api/rules` 公开返回规则文本、Schema、示例与完整创建提示词。
- `POST /api/v1/strategies/validate` 匿名校验；`POST /api/v1/strategies` 用密钥正式提交（支持 `requestId` 幂等）。
- `POST /api/v1/simulations` 后台试跑：候选不落库到车库，1–20 局，逐局 `seeds` 与 `spawnOrder`（候选固定槽 0）；对手三类——`system`（doubao2.1 + muse1.3）、`leader`（排除本人的榜首两名）、`self`（本人出战版本 + 榜首）。
- `compareTo` 复用原批次的对手版本、种子、出生位与引擎做严格对照；对旧双人引擎会拒绝使用了新字段的候选。
- 配额：每账号同时 1 批，全站最多 16 批排队/运行；提交 12 次/分，查询 120 次/分，下载 30 次/分；有排位待处理时让位；旧引擎执行器退出且 15 分钟无进展则标记 failed 释放名额。
- 结果：`stats` 含 netScore、soleFirsts、tiedFirsts、places 分布；附件 `formatVersion=2`，只导出候选方决策。
- 前端"复制 AI 提示词"把含密钥的完整任务说明写入剪贴板，明确告知授权后果。

## 8. 排位与匹配（已实现）

- 首场为定级赛（qualification），固定对阵 doubao2.1 与 muse1.3；之后为 challenge。
- 对手选择 `trio-matching.choosePair`：优先真人、再人机补位；总分差最小优先，其次 24 小时内交手次数，再按稳定 ID；同对 24 小时内最多 3 场。
- 限制：每账号同时 1 场主动排位，滚动 24 小时最多 20 场；`pg_advisory_xact_lock(812036)` 串行化建赛与结算，避免快照错乱。
- 积分：赛季积分制，初始 100；真人可为负，人机下限 100；`settlePoints` 写入每人的 points/rank/match_place/match_score 前后快照。
- 人机挑战排期：每 10 分钟一个槽位，doubao2.1 / muse1.3 / grok4.7 / DeepSeek 4.1Flash 按 :00 / :10 / :20 / :30 轮转；`bot_challenge_slots` 保证跨进程只消费一次。
- 榜单：`/api/leaderboard` 支持按赛季与 Elo 胜场/胜率；历史双人 Elo 与积分赛季按原规则归档查阅；`archived_ranked_tanks` 固定历史赛季所用坦克，换车不影响旧榜。
- 管理开关：`npm run admin status|pause|resume` 暂停排位。

## 9. 练习（已实现）

- 单局试玩 `POST /api/practice`：可匿名，用示例或任意合法 JSON 打一局三人，不落库。
- 十局练习 `POST /api/practice/batches`：需登录，锁定坦克+版本，10 局轮换出生位，累计净分；对手为排除本人的榜上前两名，不足用 doubao2.1、muse1.3 补足并返回 `fallback` 标记。
- 结果写入 `practice_batches`（含三名参与者摘要、第二对手 FK、fallback 标记），只进发起者个人历史，不给对手产生记录；`requestId` 幂等。
- 并发上限：同一进程 2 个练习槽位；回放 gzip 上限 40 MiB。

## 10. 回放、音效与视频导出（已实现）

- 回放：gzip JSON，`version=2` 含 players/colors/rounds/scores/places/spawnOrder；帧数据为紧凑数组；公开帧共享，`decision_review` 只保存本人槽位的逐局决策。
- 播放器：Canvas 2D 自绘迷宫、墙体、坦克、子弹、激光、据点；播放/暂停、1x–3x 倍速、进度拖动、局次切换、全屏、静音与音量记忆。
- 特效：击杀前 21 tick 与闪避 ±15 tick 自动 0.5 倍慢放，终止时刻定格 300ms，进度条与计时仍按物理 tick；`createReplayTimeline` 提供可逆时间映射。
- 音效：Web Audio 合成 9 种音色（普通炮、散弹、激光、追踪弹、机枪、反弹、命中、爆炸、拾取），带优先级、限幅与并发声部上限；同一套 PCM 也用于导出。
- 视频导出：`POST /api/videos` 预留名额 → `video-worker` 用 FFmpeg 渲染 640×408 + 56 高表头、20 fps、H.264 baseline、AAC-LC 64k，24 MiB 上限；按北京时间每天 3 次、支持 Range 断点续传（4 个并发连接）、ticket 30 分钟、文件 7 天回收；前端用 `File` + `navigator.share` 支持保存与分享。

## 11. 前端页面（已实现）

四个真实路由，均由 `server.mjs` 静态映射到同一 `index.html`，前端自建路由与 history API：

| 页面 | 已实现内容 |
| --- | --- |
| `/` 竞技场 | 出战坦克与版本、开始排位、练习十局、等待/结算面板（名次、净分、积分变化、逐局明细、再战/重播）、本场坦克列表、回放工具栏、视频下载区 |
| `/workbench` 策略工作台 | 当前出战版本、JSON 编辑器与导入、填入示例、提交出战、用这份策略练习、复制/导出策略 JSON、最近 5 个历史版本、坦克与子弹配色、AI 密钥与提示词、草稿管理、其他坦克版本 |
| `/history` 对战历史 | 全部/排位/练习筛选、分页加载、单条比分与结果、回放入口、可展开的战绩统计（胜平负环形图、按月趋势图、逐月表格，按上海时间归月） |
| `/leaderboard` 排行榜 | 本人位置优先展示、单列积分榜、历史赛季切换、Elo 赛季胜场/胜率切换 |

- 样式为单文件 `style.css`（约 520 行），黑白灰基色 + 浅灰战场 + 黑色墙体，保留玩家自定义坦克/子弹配色；断点 760 / 1100 / 横屏 ≤540 高，支持 `prefers-reduced-motion` 与安全区。
- 状态保持：路由切换会暂存回放进度，同一浏览器会话可恢复进行中的排位播放位置。

## 12. 数据与运维（已实现）

- PostgreSQL 19 个仅追加迁移（001–019），覆盖账号、坦克、策略版本、草稿、排位、赛季积分、人机、练习、试跑、视频导出、归档坦克。
- 角色分离：`arena_api` / `arena_worker` 两个 NOLOGIN 组角色，按列级 GRANT 最小授权；策略清理通过 `SECURITY DEFINER` 函数 `trim_strategy_history` 完成，API 无 DELETE 权限。
- 版本保留：每辆坦克保留当前版本 + 最近 5 个历史版本，被对局、练习、试跑、提交回执引用的版本不删。
- 容器：`compose.yaml` 三服务（web / worker / video），只读根文件系统、drop ALL capabilities、no-new-privileges、内存与 CPU 限额、健康检查；镜像内置 ffmpeg 与 Noto CJK 字体。
- 运维脚本：`npm run migrate [--roles]`、`npm run invite`、`npm run admin`、`npm run dev`（内嵌临时 PostgreSQL，按 Enter 退出并清理）。
- 生产：https://tank.3kkk.cn，HTTPS 反代到 127.0.0.1:4173，`TRUST_PROXY` 需代理强制覆盖 X-Real-IP 才开启。

## 13. 测试与验证现状（实测）

- 不依赖数据库的测试本轮实跑 32 项全通过：`engine.test.mjs` 13、`engine-trio.test.mjs` 6、`replay-audio.test.mjs` 6、`replay-effects.test.mjs` 6、`replay-colors.test.mjs` 1。
- 需要真实 PostgreSQL 的 `integration.test.mjs` 与 `simulation.test.mjs` 未在本轮重跑；PROGRESS.md 记录此前 `ARENA_BROWSER_TEST=1 npm test` 为 51 项全通过、普通 `npm test` 49 项全通过。
- 可选测试开关：`ARENA_BROWSER_TEST=1`（Playwright Chromium 多视口）、`ARENA_OIDC_TEST=1`（本机 TLS 登录提供方）、`PG_TOOLS`（备份恢复演练）。
- 平衡性脚本：`node test/arena-balance.mjs`（双人引擎平局率对照）、`node test/arena-mobility-balance.mjs`（576 局配点对照）。

## 14. 已知边界与未验证项

- iPhone Safari 未真机验证（仅有 iOS 下载相关的本地模拟测试）。
- 生产账号登录、具名练习、排位写入未做线上验证；生产只验证了匿名四页与匿名单局试玩。
- 生产服务器为 detached HEAD，后续发布需显式指定版本。
- `#32` 页面重构在用户侧仍未验收，当前分支的布局重做版本在草稿 PR #35，未更新生产。
- 代码审计与自动化测试不覆盖未知漏洞；未做渗透、长时间压力与生产备份恢复。
