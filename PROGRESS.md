# 开发进度

## 2026-12-02 电脑端布局按设计提案重构（issue #38）

用户确认 `docs/design/desktop-layout-proposal.html` 为最新电脑端设计，此前 PR #35 的四页方案不满意。需求为「参考设计稿重构页面布局，功能按需实现」。

实施：保留四个路由（拆路由要重写导航、回放进度暂存和播放器挂载，风险大于收益；工作台与历史页各有 40 多个功能元素，塞进弹窗不可用）。首页改为设计稿布局：顶部操作栏（品牌 + 导航 + 出战状态 + 复制 AI 提示词 + 开始排位 + 登录）、主区两栏（战场卡 + 排行榜侧栏）、战场下方可展开「对局详情」。其余三页保留结构、套用设计稿视觉令牌。登录改为需要身份的入口触发弹窗（未登录点开始排位或复制提示词都会打开账号弹窗）。

关键改动：`arena/public/style.css` 整份重写，替换原第 266 行起的 82 行暗色主题覆盖（`--bg #0b1118`、`--accent #63e6c6`）为设计稿浅色方案（`--canvas #f1f1ef`、`--ink #171717`、白卡片、4px 圆角）。`index.html` 首页重构，新增 `homeBoard`/`homeStanding` 首页榜单容器，避免与排行榜页的 `board`/`myStanding` 冲突。`app.mjs` 抽出 `renderBoardRows` 供首页与排行榜页共用；新增首页复制 AI 提示词处理。`ai-workflow.mjs` 导出 `trainingPrompt` 供首页复用。

验证：`ARENA_BROWSER_TEST=1 npm test` 51 项全部通过；普通 `npm test` 49 项通过。独立 Chromium 检查 1440×1000、1280×800、390×844、844×390 四尺寸 × 四页，无横向溢出、0 页面错误。布局几何实测：桌面操作栏 64px 高、战场卡 1026px 宽、排行榜侧栏 342px 宽；手机单栏、导航固定底部（gap 0、高 52px）；横屏两栏（614px + 210px）。首页榜单正确渲染 4 条系统人机；未登录点开始排位与复制提示词均弹出账号弹窗。

修复过程中同步更新 `test/personalization-browser.mjs`：统计区改为可折叠 `details` 后，断言前需先展开。`history-stats.mjs` 增加 `toggle` 监听，展开时重绘图表（折叠时 `statsData` 宽度为 0，`ResizeObserver` 之外需要显式重绘）。

已合并并部署，详见下方「合并 PR #40 并部署新布局」。
## 2026-12-02 排位匹配枯竭与限流反馈修复（#39）

用户继续反馈“开启排位还是没反应”，并看到一个 429。定位到三个独立问题。

一、匹配池枯竭是主因。`src/trio-matching.mjs` 的 `choosePair` 把“24 小时内同场 3 次”当硬过滤：候选与发起人同场 ≥3 直接丢弃，任意两对手同场 ≥3 直接跳过。线上池子只有 3 真人 + 4 人机共 21 个 pair、理论上限 63 次，用真实积分模拟，单人 24 小时最多发起 9 场，第 10 次必然 409；叠加人机每 10 分钟抢占 pair 后人类 1 小时即被拒。线上排行榜局数停在 7/9/6/7/6/9/7、连续轮询 12 分钟无新比赛，人机调度走同一函数也建不出赛。

二、429 来自反代 nginx 突发限流，返回 HTML 而非 JSON。实测并发 400 次 → 56 个 200、344 个 429；顺序 200 次全 200。前端把它当业务错误，把按钮文案改成“确认上次排位”，误导玩家去确认一场服务端从未受理的排位。

三、409/429 只在 #queueStatus 加一行 12px 灰字，按钮外观与可用性都不变。

修复（用户指示“不做限制或者放宽限制”）：

- 同场次数改为纯排序偏好，不再排除候选，也不再因定级赛重复基线对手而返回 null；池子里只要有合格对手就一定能建赛。
- `api()` 识别 429（含无 JSON 的 HTML 响应），读取 `Retry-After`，抛带 `retryAfter` 的错误。
- 竞技场接管冷却：倒计时期间禁用发起与再战，按钮显示“请等 N 秒”，状态行提示限流并标色；冷却结束自动恢复。限流不再写入 pendingRank，避免出现“确认上次排位”。
- 内部轮询遇到 429 不覆盖可见反馈，冷却期内暂停轮询，避免自我打满限流窗口。

验证：`npm test` 49 项通过；`ARENA_BROWSER_TEST=1 npm test` 51 项通过（新增 429 用例覆盖 JSON 与 HTML 两种响应、冷却倒计时、不发送第三次请求、到期自动恢复）。本地真实后端连续建赛 20 场全部 202、零 409（修复前第 10 次起必拒）；浏览器端连续发起两次均成功。尚未部署生产。

## 2026-12-02 排位按钮无反馈修复

用户反馈线上已登录后“开始排位没反应”。通过浏览器在已登录场景注入 /api/challenges 503，复现按钮保持 disabled、竞技场仅显示“正在读取排位状态”、实际错误藏在已关闭账号窗口的问题。/api/loadout、/api/me 读取失败也缺少竞技场恢复入口，关键读取未设超时。

修复：关键状态读取增加 12 秒超时，竞技场直接显示具体读取失败原因，提供“重新读取出战状态”；重读期间禁用发起按钮，恢复成功后可重新发起。失败及重试不创建比赛、不改变幂等请求编号逻辑。

验证：新增真实 Chromium 用例分别模拟登录状态、策略和排位读取 503，再点击重读，确认按钮恢复，后续点击仅发出一次比赛请求；独立验证悬挂请求转为超时提示。ARENA_BROWSER_TEST=1 npm test：51 项全部通过。不能据此追溯用户当次线上请求的具体错误；这是已稳定复现的同类代码故障。

基于 main 的独立热修复分支 codex/fix-ranked-read-feedback，未混入 PR #35 的布局重做，已按用户授权部署 3d58b9a。


## 当前

2026-12-02：已接手 #31、#32、#33，代码及 Chromium 回归已完成，已提交 PR #34（https://github.com/wzuu/tank-strategy-arena/pull/34）；Issue #31、#32、#33 已以 completed 关闭，PR #34 已合并至 main（5c8c8e1）；已按用户授权将 cbcbbd1 部署到生产。

## 已实施

- #31：练习和试跑三人化；榜单排除本人、两份对手快照、spawnOrder、三人净分与历史格式、旧双人兼容、019 迁移与第二对手版本保留。同步规则、接口、AI 提示词和 README。
- #32：正式四页改为深色竞技场工作区；桌面工作台双栏、历史统计侧栏、手机底部导航及横屏布局；版本与配色按需展开。真实接口与路由已接入。
- #33：修复旧三人 compareTo 白名单不一致，修正经历史提交独立验证的过期双人 golden；补整数出生位验证。审计记录见 docs/audits/2026-12-02-code-audit.md。

## 验证

- 初始 npm test：48 项，47 通过、1 项历史 golden 失败。
- 新试跑集成测试：2 项通过，包括两种归档三人引擎 compareTo、旧双人下载与对照、候选方私有 review。
- 独立 Chromium 检查：匿名四页 × 390×844、568×320、844×390、1280×800、1600×1000，无横向溢出，导航在视口内，0 页面错误。
- 登录四页 × 390×844、844×390、1280×800，无横向溢出；登录 200，策略提交 201，十局三人练习 200，历史回放三方比分与倍速可用，0 页面错误。
- npm audit --omit=dev：0 个已知漏洞。
- `ARENA_BROWSER_TEST=1 npm test`：50 项全部通过（包含真实 PostgreSQL、Chromium、AAC/MP4）。
- 此后补充了连续 20 次退出仍可用的回归测试；独立 `npm test` 重跑 49 项全部通过。并行补跑曾出现视频取消传输后配额释放的时序失败，已记录，不归为确定根因。

## 下一步

PR #34 已合并，本地 main 已同步。iPhone Safari 未真机验证。生产已部署 PR 的 cbcbbd1，服务器 checkout 为 detached HEAD，后续发布应明确指定版本。

## 决策

- 用户确认先用 origin/main 覆盖本地，再确认启动三个 Issue 的实施计划。旧本地改动备份在仓库外，本次未将旧 design/ 或前端补丁合回。
- 计划文档中的“待确认”状态已更正：用户已确认实施。

- 实际采用同一工作分支、按训练/UI/审计分提交，统一 PR 验证三人数据与页面；与原计划的分支组织方式不同，功能范围与验收不变。

## 2026-12-02 生产重新部署

- 用户授权密码认证及重新部署；凭据未写入文件或仓库。
- 目标 https://tank.3kkk.cn，部署提交 cbcbbd17ff0ab5d0751929857e23d5cf5c255cbf。旧提交 7ffd4a1、旧镜像标签 tank-strategy-arena:before-20261202 保留。
- 先构建，再暂停排位、停 web/worker/video、备份、执行迁移和角色授权、启动服务、健康检查后恢复排位。迁移从 018 升到 019。
- 备份目录 /var/backups/tank-strategy-arena/20261202T014811Z，数据库与运行配置文件权限 0600、目录 0700。部署前后 profiles=4、strategies=8、matches=53、practice=2，数量相同。
- web、worker、video 均运行，web 和数据库 healthy；公网 /health 正常，engine=68068ee5c24bbccdb4561c54。
- app.mjs、style.css、index.html、training-api.txt 公网内容与本地部署版本逐字节相同。
- 公网 Chromium：1280×800、390×844、844×390 下四页返回 200、无横向溢出，0 页面错误。匿名单局试玩返回 200、version=2、三名玩家、三方 places/scores。
- 未进行生产账号登录、具名练习或排位写入验证；iPhone Safari 未真机验证。PR 仍开放，部署不等于已合并。

## 2026-12-02 关闭已处理 Issue

按用户要求关闭 #31、#32、#33，并通过 GitHub API 核实 state=closed、state_reason=completed。PR #34 仍开放，未执行合并。

## 2026-12-02 合并 PR #34

按用户授权通过 GitHub 正常合并 PR #34，合并前状态 CLEAN、MERGEABLE，无待运行检查。已核实状态 MERGED、合并提交 5c8c8e1782d0039387168b2d87a25643d6f84034；本地 main 已快进同步。此前“PR 未合并”的记录为当时状态，现已更正。生产仍运行已验证的 cbcbbd1，本次合并未重启服务。

## 2026-12-02 合并并部署排位恢复修复

用户确认合并 PR #36 并部署；已核实 MERGED，部署提交 3d58b9a245796f818e263c2298eec4574b4c10bc。PR #35 的布局仍待验收，未进入本次部署。

先构建，再暂停排位、停止应用服务、备份、校验备份目录、运行幂等迁移和授权、启动服务及恢复排位。数据库仍为 019；部署前后 profiles=4、strategies=8、matches=53、practice=2。备份 /var/backups/tank-strategy-arena/20261202T022134Z，数据库与运行配置文件权限 0600；旧镜像标签 tank-strategy-arena:before-ranked-hotfix-20261202 保留。

web/worker/video 运行，Web 与数据库 healthy。公网 app.mjs、index.html、style.css 与发布版本逐字节相同；/health 正常、引擎 68068ee5c24bbccdb4561c54 不变。在实际公网页面拦截并模拟已登录状态和读取 503，验证竞技场显示错误、重读成功、发起按钮恢复及单次 POST，0 页面错误。验证拦截了发起请求，没有创建真实生产比赛；未验证用户当次请求的具体错误或真实账号的完整排位结果。

## 2026-12-02 合并 PR #40 并部署新布局

按用户要求合并 PR #40（e1e01ee29c75d83acd85101c171b7d1057eda703）并重新部署 https://tank.3kkk.cn。合并前 PR 为草稿、CLEAN/MERGEABLE，已先标记 ready 再合并；分支 codex/issue-38-layout-redesign。合并后 main 上 `ARENA_BROWSER_TEST=1 npm test` 51 项全部通过（普通测试 49 项）。

部署沿用既有流程：标记旧镜像 tank-strategy-arena:before-layout-20261202，检出 e1e01ee，构建镜像，暂停排位，停 web/worker/video，备份，幂等迁移与角色授权，启动，健康检查，恢复排位。本次仅前端资源变化，无新增迁移，数据库仍为 019。备份目录 /var/backups/tank-strategy-arena/20261202T042259Z，数据库 dump 44.5 MB，运行配置权限 0600、目录 0700。

线上核对：web、worker、video 运行，web 与数据库 healthy；/health 正常，engine=68068ee5c24bbccdb4561c54 不变；部署前后 profiles=4、strategies=8、matches=53、practice=2 相同；公网 app.mjs、style.css、replay-render.mjs 与发布版本逐字节一致，`/` 返回的 index.html 哈希与 e1e01ee 源文件一致（`/index.html` 路由本身需登录并返回 401 JSON）。

公网 Chromium 1440×900 与 390×844：标题为「排位竞技场 · 坦克策略竞技场」，无横向溢出、0 页面错误；在线上载入 replay-render.mjs 绘制采样，背景 #e7e7e4、墙体 #181818、网格可读。截图为 /tmp/prod-arena-desktop.png 与 /tmp/prod-arena-mobile.png。未进行生产账号登录、具名练习或排位写入验证；iPhone Safari 未真机验证。

环境备注：本机默认 TUN 代理会阻断 22 端口，本次 SSH 通过绑定物理网卡（`ssh -o BindInterface=en1`）直连；未改动服务器网络或 SSH 配置。PR #37（docs/feature-summary）基于旧布局分支，已与 main 冲突，未合并；docs/design/ 仍在其中。

## 2026-12-02 排位匹配和限流反馈回归

PR #41 的远端分支已包含 #40 布局以及最新 main 的布局部署记录。同场次数降为匹配排序偏好，保留每日主动发起上限。首页发起失败时在操作栏下方显示原因，409 将按钮改为「重试排位」，429 显示倒计时并暂停发起。若此前的请求结果未知，冷却后继续以原请求编号确认。

`ARENA_BROWSER_TEST=1 npm test` 51 项全部通过。覆盖小池重复建赛、移动端首屏的 409 反馈、JSON 与 HTML 429、冷却恢复及此前请求丢失响应后用原编号取回比赛。本次代码无新增数据库迁移。

## 2026-12-02 发布排位匹配修复并收尾

- PR #41 合并至 main 并发布提交 `8ede8aa9ce7e4405adc44e5c482bbd40eae76723`。合并树与通过 51 项 Chromium 回归的分支树一致。
- 服务切换前保留旧镜像 `tank-strategy-arena:before-ranked-matchmaking-e1e01ee`，备份目录为 `/var/backups/tank-strategy-arena/20261202T053416Z-ranked-xhjYiO`。数据库和运行配置归档权限为 0600，数据库归档目录可读取。切换前后 profiles=4、strategies=9、matches=53、practice=2，数据库版本为 019。web、worker、video 均运行新镜像，排位已恢复。
- 管理容器使用数据库所在的内部网络。首次启用时误选 Web 的两张网络，暂停命令未执行。核对旧服务健康后修正网络选择，随后完成切换。
- 公网健康检查通过，首页 HTML、app.mjs、style.css、replay-render.mjs 与发布版本逐字节一致。Chromium 在 1440×900、390×844、844×390 下检查四个路由，无横向溢出和页面错误。在公网页面通过请求拦截验证首屏 409、JSON 与 HTML 429 和冷却恢复。未用真实生产账号创建排位，iPhone Safari 未真机验证。
- #39、#38、#32 已以 completed 关闭。仅含三份文档和两条忽略规则的 PR #42 替代 #37，当前待合并。旧 PR #37 已关闭，原分支保留。
