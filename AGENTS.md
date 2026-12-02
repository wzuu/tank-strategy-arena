# 坦克策略竞技场协作入口

禁止输出 emoji。沟通用中文，代码沿用既有风格，不引入新依赖。

## 0. 当前状态

- 当前源码包含 #43、#44、#46、#50，数据库迁移至 020。桌面大厅以 docs/design/crown-lobby 的 A 稿为准。策略文件、逐车皮肤、工具授权和训练导出使用同一套服务端数据。生产状态另见部署记录。

- 手机端独立登录页和首页改版通过视觉验收与 51 项 Chromium 回归，见 PR #49。后续手机排位显示和坦克配置由 #43 跟进。

- #39 已完成。PR #41 已合并并部署 8ede8aa，排位已恢复。同场次数由硬过滤改为排序偏好，发起错误与 429 倒计时在首页操作栏下方可见。Chromium 全套 51 项通过，验收及回滚信息见 PROGRESS.md。
- 电脑端布局按设计提案重构（issue #38）；PR #40 已合并（e1e01ee）并部署至 https://tank.3kkk.cn。首页为顶部操作栏 + 战场卡 + 排行榜侧栏；其余三页保留结构、统一视觉令牌；回放 canvas 同步为浅色地图、黑色墙体、细网格与深色子弹。
- 2026-12-02 布局发布验证：`ARENA_BROWSER_TEST=1 npm test` 51 项通过；公网 app.mjs、style.css、replay-render.mjs 与发布版本逐字节一致；桌面 1440×900、手机 390×844 无横向溢出、0 页面错误；线上 canvas 采样底色 #e7e7e4、墙体 #181818；部署前后 profiles=4、strategies=8、matches=53、practice=2 不变；排位已恢复。iPhone Safari 未真机验证。
- 用户确认提案为最新电脑端设计，推翻「不得引用仓库外旧设计稿」的旧约束；旧约束针对更早被否决的设计稿，不适用于该文件。
- 排位初始化读取失败修复 PR #36 曾部署 3d58b9a，已被本次 e1e01ee 覆盖。
- #32 和 #38 已关闭为 completed，正式布局见 PR #40。设计稿、功能总结及忽略规则已由 PR #42 合并至 main（85a8bb1）。旧 PR #37 已关闭。
- #31、#33 已完成。PR #34、#36、#40 已合并。
- 三人训练、四页正式 UI 调整与代码审计已实施，Chromium 全套 50 项通过，PR #34 已提交，普通测试 49 项通过。细节及最终验证见 PROGRESS.md。
- PR #41 无新增迁移，生产数据库仍为 019。生产当前部署 8ede8aa。
- 用户此前要求以云端覆盖本地；旧本地设计稿和横屏改动已移至仓库外备份，当前实现基于远程版本重新开发。

## 接手与验证

先读本文件、PROGRESS.md，再核对 git 状态和实际代码。Node.js 24、ESM、PostgreSQL；应用在 arena/，正式前端在 arena/public/。

- 构建：cd arena && npm run build
- 测试：cd arena && npm test
- 浏览器回归：cd arena && ARENA_BROWSER_TEST=1 npm test
- 本地预览：cd arena && npm run dev，访问 http://127.0.0.1:4173/，结束时按 Enter。

## 边界

保留账号数据、策略版本与历史回放；不得泄露对手策略或密钥。迁移只能追加，不能改已发布版本号。不提交 .env、node_modules、public/generated。生产变更、数据删除、技术栈替换和全局安装需要另行确认。提交标题用英文祈使句；完成任务后更新 PROGRESS.md 和当前状态。

实施与验收计划：docs/superpowers/plans/2026-12-02-issues-31-33.md。
