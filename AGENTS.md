# 坦克策略竞技场协作入口

禁止输出 emoji。沟通用中文，代码沿用既有风格，不引入新依赖。

## 0. 当前状态

- 电脑端布局按 `docs/design/desktop-layout-proposal.html` 重构（issue #38），分支 codex/issue-38-layout-redesign。首页改为顶部操作栏 + 战场卡 + 排行榜侧栏；其余三页保留结构、统一视觉令牌；登录改为需要身份的入口触发弹窗。`ARENA_BROWSER_TEST=1 npm test` 51 项全通过，四尺寸无横向溢出、0 页面错误。待用户视觉验收，未更新生产。
- 用户确认提案为最新电脑端设计，推翻「不得引用仓库外旧设计稿」的旧约束；旧约束针对更早被否决的设计稿，不适用于该文件。设计文件已入库 docs/design/。
- 排位初始化读取失败导致按钮无反馈的修复已完成，PR #36 已合并并部署 3d58b9a，51 项 Chromium 全套通过，线上健康及错误恢复入口已验证。
- #32 已重新打开，原四页布局方案（草稿 PR #35）已被 #38 取代。

- #31、#33 已完成。PR #34、#36 已合并。
- 三人训练、四页正式 UI 调整与代码审计已实施，Chromium 全套 50 项通过，PR #34 已提交，普通测试 49 项通过。细节及最终验证见 PROGRESS.md。
- 019 为新增迁移。已按用户授权将 3d58b9a 部署至 https://tank.3kkk.cn，019 迁移已应用；iPhone Safari 未真机验证。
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
