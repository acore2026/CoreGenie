# AGENTS.md

## 项目说明

这是一个基于 AnythingLLM 改造的中文 Agent 工作台，重点支持 3GPP 提案格式转换、提案分析、公司技术路线分析和通用知识工作。

主要目录：

- `frontend/`：React + Vite 前端。
- `server/`：Node.js 24 + TypeScript 服务端、Prisma 数据层、Agent 运行时和 Vitest 测试。
- `collector/`：文档采集与解析服务。
- `server/agent-system/`：Agent 调度和运行逻辑。
- `agent-config/`：全局提示词、Agent 定义和 Skill 包的唯一配置来源。
- `server/agent-skills/`：Skill 加载、版本管理和初始化逻辑，不放配置副本。
- `.interface-design/system.md`：现有界面设计规范。

## 开发原则

- 先读相关代码，再动手；尽量沿用现有组件、模型和工具。
- 修改范围要小。不要顺手重构无关代码，也不要覆盖工作区里已有的未提交修改。
- 不要编辑 `node_modules/`、`frontend/dist/`、数据库文件或临时测试产物。
- 搜索文件和文本优先使用 `rg`、`rg --files`。
- 修改端侧生态洞察（`/insights`、`device-service-insights`）的入口、新闻来源、调研流程、分析方法或报告行为时，在同一次改动中同步更新 `docs/help/architecture/device-service-insights.md`。流程变化时同步修改 `docs/help/diagrams/device-service-insights.svg`，并检查帮助页的实际显示。
- 修改种子 Agent 的名称、描述、提示词或绑定关系时，更新种子版本，并同步修改对应测试。
- 提示词和 Skill 内容只改 `agent-config/`。不要在服务端代码中另存副本；未启用同步的安装使用 `server/agent-skills/seed.ts` 中的统一种子版本。

## 语言与文案

产品界面默认使用简体中文。为方便外籍 3GPP 标准同事使用，**工具箱（`/tools` 及其 4 个 3GPP 工具）、登录页和左侧导航栏**支持中/英双语切换（通过页面右上角 `中文 / EN` 切换，或使用 `?lang=en` 直达英文并记住选择）；其余页面保持简体中文，不要加入浏览器语言自动检测或其他语言资源。

面向用户的中文必须自然、直接，像同事之间说明功能，不要写成宣传稿、论文或 AI 自动生成的总结。

### 写法要求

- 先说用户能做什么，再补充必要条件。
- 使用短句和常用词，能具体说明就不要使用抽象名词。
- 按钮通常使用动词，例如“查看指南”“复制示例”“生成报告”。
- 说明限制时直接说事实，例如“流程图看不清时，助手会直接说明”。
- 3GPP、TDoc、KI、WI、SA2、Agent、Skill 等领域术语可以保留；不常见的内部术语不要直接暴露给用户。
- 不要为了显得专业而堆叠“核验、治理、演进、交付、沉淀、闭环、赋能”等词。

### 避免这些表达

| 避免 | 建议写法 |
| --- | --- |
| 证据边界 | 使用时请注意 |
| 可追踪中文报告 | 中文分析报告，并列出所用资料 |
| TDoc 谱系账本 | 按会议整理的 TDoc 清单和版本关系 |
| 证据驱动的分析 | 根据 TDoc 和会议材料进行分析 |
| 受治理的 Agent 工作流 | 助手分步完成任务 |
| 沉淀为可复用知识 | 保存到工作区，之后可以继续使用 |
| 构建完整闭环 | 完成任务并保存结果 |
| 深度赋能用户 | 帮助用户完成具体任务 |

发现一句话读起来不像真实用户或同事会说时，重写它，不要只替换个别词。

## 3GPP 内容要求

- 公司提案不等于 3GPP 已采纳的结论；是否通过要看会议结果和正式材料。
- 涉及最新会议、文档版本或当前状态时，应重新查看官方资料。
- 流程图看不清、文档缺失或资料不完整时，明确说明，不要猜测。
- 对外报告使用清楚的章节名，例如“提案对比”“技术路线变化”“会议结果”“参考资料”。
- 报告结论应注明所用 TDoc 或会议材料，但不要把内部检查术语写进用户文案。
- 提案转 Markdown 时保留原图和嵌入对象；看不清的图不要改写成 Mermaid 或补画内容。

## 前端

- 沿用现有 Tailwind、主题变量和组件写法。
- 新页面或明显的界面调整要同时检查桌面端和移动端。
- 交互控件必须有正常、悬停、聚焦、禁用和加载状态。
- 示例可以填入输入框，但未经用户确认不得自动发送。
- 用户可见文案放在简体中文翻译文件中；不要在组件中新增大段英文文案。

常用命令：

```bash
cd frontend
pnpm lint:check
pnpm build
```

## 服务端与 Agent

- 服务端使用 ESM TypeScript。开发时通过 `tsx watch` 运行，生产环境使用 Node.js 24 运行编译后的 `server/dist/index.js`。
- Agent 工具和 Skill 的行为要可测试；修改完成条件、工具权限或恢复逻辑时补充针对性测试。
- 保留运行中的部分结果和错误信息，不要用模糊的“执行失败”覆盖具体原因。
- 不要把内部文件路径、调试字段或实现术语直接显示给普通用户。

常用命令：

```bash
cd server
pnpm lint:check
pnpm exec vitest run --config vitest.config.ts __tests__/endpoints/agentWizard.test.ts
```

## 验证与交付

在仓库根目录使用 pnpm 安装和检查整个项目。浏览器回归首次运行前，执行 `pnpm --dir frontend exec playwright install chromium`。

```bash
pnpm install --frozen-lockfile
pnpm prisma:generate
pnpm typecheck
pnpm lint:ci
pnpm test
pnpm build
```

- 先运行与改动直接相关的测试，再根据风险决定是否运行完整 lint 或构建。
- 前端文案或界面改动至少检查一次实际渲染结果。
- 完成后说明改了什么、验证了什么，以及是否还有已知限制。
- 汇报时使用简洁中文，不写“全面赋能、显著提升、形成闭环、打造体验”等空话。
