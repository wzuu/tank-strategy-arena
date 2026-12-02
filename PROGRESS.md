# 开发进度

## 2026-12-02 功能总结

按用户要求梳理当前项目功能与已实现能力，输出 docs/summaries/2026-12-02-feature-summary.md。依据分支 codex/issue-32-layout-redesign（HEAD 749ce22）的实际代码、19 个迁移与部署配置，未把计划条目当作已完成事实；文中已标注第 11 节前端页面结构属于未合并的草稿 PR #35，与 main 现状的差异在文档开头写明。

验证方式：通读 src/、public/、test/、迁移与部署文件；实跑不依赖数据库的 5 个测试文件，32 项全部通过（engine 13、engine-trio 6、replay-audio 6、replay-effects 6、replay-colors 1）。需要真实 PostgreSQL 的 integration 与 simulation 测试本轮未重跑，沿用此前记录。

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
