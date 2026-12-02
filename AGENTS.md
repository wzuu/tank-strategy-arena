# 坦克策略竞技场协作入口

禁止输出 emoji。沟通用中文，代码沿用既有风格，不引入新依赖。

## 0. 当前状态

- 排位初始化读取失败的恢复修复见独立 PR #36；当前布局分支已同步，两个分支均 51 项浏览器全套通过，PR #36 已合并并部署 3d58b9a，线上错误恢复入口及健康检查通过。

- #31、#33 保持已完成；#32 因页面重构未达到用户要求已重新打开，重做版本见草稿 PR #35，51 项浏览器全套通过，待用户视觉验收；未更新生产。PR #34 已合并。
- 用户明确要求不参考之前本地改动或设计。新版布局必须从玩家任务重新组织，不能仅换色；不得引用仓库外旧设计稿。
- 三人训练、四页正式 UI 调整与代码审计已实施，Chromium 全套 50 项通过，PR #34 已提交，普通测试 49 项通过。细节及最终验证见 PROGRESS.md。
- 当前工作分支 codex/issue-32-layout-redesign；基于最新 main。
- 019 为新增迁移。已按用户授权将 cbcbbd1 部署至 https://tank.3kkk.cn，019 迁移已应用；iPhone Safari 未真机验证。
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
