# 设计文件

## desktop-layout-proposal.html

电脑端首页布局基线。单文件、内联 CSS 与 JS、无外部依赖，可直接用浏览器打开查看。

### 状态

用户已确认此文件为**最新的电脑端布局设计**，取代此前 PR #35 的四页布局方案。相关决策与实施范围见 [#38](https://github.com/wzuu/tank-strategy-arena/issues/38)。[PR #40](https://github.com/wzuu/tank-strategy-arena/pull/40) 已按此方案调整正式首页并部署。

此决策推翻了 `AGENTS.md` 中「不得引用仓库外旧设计稿」的旧约束——该约束针对的是更早被否决的设计稿，不适用于本文件。后续接手者不应把它当作废弃稿删除。

### 适用范围（重要）

**只有首页（竞技场 `/`）按本设计的布局实现。其他页面不照搬布局，只沿用首页的视觉风格。**

| 页面 | 布局 | 视觉 |
| --- | --- | --- |
| 首页 竞技场 `/` | 按设计稿实现（顶部操作栏 + 战场主区 + 排行榜侧栏） | 设计稿 |
| 策略工作台 `/workbench` | 保留现有结构 | 沿用首页风格 |
| 对战历史 `/history` | 保留现有结构 | 沿用首页风格 |
| 排行榜 `/leaderboard` | 保留现有结构 | 沿用首页风格 |

四个路由继续保留，**不压成单页 dashboard**。设计稿里的 3 个 dialog（历史回放、AI 与策略设置、规则）作为首页的次级入口参考，不取代独立页面。

登录仍走弹窗：在「开始排位」「复制 AI 提示词」等需要身份的入口触发。

### 需要统一的视觉风格

从设计稿提取，其他页面套用同一套：

- 色板：`--ink #171717`、`--muted #707070`、`--line #d4d4d1`、`--line-strong #a6a6a2`、`--paper #fff`、`--canvas #f1f1ef`、`--soft #e8e8e5`
- 字体：正文用 `--sans`（Inter / PingFang SC / Microsoft YaHei / system-ui），小标题与数字用 `--mono`（SFMono-Regular / Consolas）
- 组件：`.btn`（38px 高、4px 圆角、1px 边框，主按钮黑底白字）、`.card`（1px 边框、5px 圆角、白底）、`.eyebrow`（9px 等宽、字距 .13em 的小标签）
- 焦点与动效：`:focus-visible` 2px 黑描边；过渡 .15s；支持 `prefers-reduced-motion`
- 断点：1100px、820px

正式页面使用 `arena/public/style.css` 的浅色方案。

### 使用边界

这是**静态演示**，不是可直接部署的实现：

- 无任何 `fetch` / `/api/` 调用，数据全部硬编码（黑曜、林默、1,286 分等演示值）
- 无路由能力（无 `pushState` / `popstate` / `data-route`）
- 无登录 / 账号 UI

因此它只作为首页的视觉、布局、信息层级与交互组织参考。正式实现必须接入现有接口与真实数据，并补齐账号入口及策略工作台、对战历史、排行榜等现有能力，具体要求见 issue #38。

### 结构要点

- 顶部操作栏：品牌、出战状态、复制 AI 提示词、开始排位、更多菜单
- 主区两栏：左侧战场卡（计分板 + 战场 + 回放控件 + 回放操作），右侧排行榜侧栏（本人名次 + 榜单 + 计分规则）
- 战场下方可展开「对局详情」
- 断点：1100px、820px，并支持 `prefers-reduced-motion`

## powerup-icons/

#63 四种拾取物（道具）图标的已确认稿。`powerup-icons.png` 为 880×308 位图，`powerup-icons.svg` 为矢量源。功能已随 #63 上线，图标绘制函数与战场共用（见 AGENTS.md）。原始稿从遗留的 `issue-assets/63-powerup-icons` 分支归档于此。

## match-record/

#66 战绩页（对战历史 / 战绩结算）的已确认设计稿：`history-desktop.png`（1450×840）、`history-mobile.png`（390×844）、`history-preview.html`（单文件交互稿，内联 base64 背景图）。功能已随 #66 上线。原始稿从遗留的 `issue-assets/66-match-record-design` 分支归档于此。

## polar-talents/

[#76 极地大乱斗天赋配置页](https://github.com/wzuu/tank-strategy-arena/issues/76) 的[桌面设计稿](polar-talents/talents-desktop.png)用于视觉验收，[手机效果图](polar-talents/talents-mobile.png)供后续设计参考。下载[交互原型](polar-talents/talents.html)后可用浏览器离线打开，预览中的配置只保存在本机。
