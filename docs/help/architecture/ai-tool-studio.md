# 用 AI 做工具：个人创作工坊与工具市场

> **文档定位（L2 专题 · 工具创作与市场视图）** ｜ 返回 [软件架构总览](../architecture.md)

面对规则明确、反复使用的小工具需求（如批量处理表格、整理会议文档），每次都靠对话助手现写脚本既慢也不稳定。**「用 AI 做工具」**把流程拆成两段：**先在私有工坊里由 AI 写代码并跑通自测，确认好用后再发布到工具市场**。之后团队成员直接按界面操作，不再消耗大模型。

![CoreGenie 用 AI 做工具架构：用户从 /tools 进入个人创作工坊生成工具草稿，经受限打包、不可变落盘与沙箱测试门禁后发布到市场；运行时由受限 iframe 与断网 tool-app 沙箱实现双层隔离。](../diagrams/ai-tool-studio.svg)

## 1. 创作与发布主流程

整个链路分三步，把“开发草稿”与“正式使用”彻底分开：

1. **进入个人创作工坊**：从 `/tools` 卡片触发 `POST /api/tool-apps/studio`，系统为当前用户自动打开一间私有的「个人工具创作」工作区（一人一间，并发点击也不会重复创建）。该工作区通过 `pinnedAgentId` 固定绑定专用的 [工具应用构建助手](../../../agent-config/agents/tool-app-builder.yaml)（使用 `default-react` 引擎），配合 [tool-app-builder Skill](../../../agent-config/skills/tool-app-builder/SKILL.md) 在 `/workspace/tool-apps/<name>/` 下生成草稿。
2. **打包与测试门禁**：草稿目录包含清单 `tool.json`、React 界面、Python 后端函数与 `tests/cases.json`。构建助手调用 [tool_app.preview](../../../server/tools/toolApps.ts) 后，服务端 [build.ts](../../../server/services/toolApps/build.ts) 会做三件事：
   - **安全读源与受限打包**：阻止符号链接越界和超大目录；用 `esbuild` 打包前端代码时**仅放行 React 和本地相对文件**，不允许引入任意第三方包。
   - **不可变版本落盘**：把源码、受控运行入口与前端包按内容 SHA-256 写入 `.tool-market/<id>/<digest>/`，落盘后不再原地修改。
   - **测试通过才给预览**：先在隔离沙箱里实跑 `tests/cases.json`（至少通过 1 条），才会生成作者可见的预览链接 `/tools/apps/<id>?preview=1`。
3. **原子发布与平滑升级**：数据库 `tool_apps` 用单行记录维护 `preview` 与 `published` 两个版本指针。作者在预览页确认后点发布（或明确要求助手发布），即可原子切换到固定市场地址 `/tools/apps/<id>`。作者后续继续改草稿不会影响正在用正式版的同事；若版本刚更新，旧页面发起调用会收到 `409` 提示刷新；旧构建目录会等正在运行的调用结束后，由后台定时任务（每 6 小时）自动清理。

## 2. 运行期双层安全隔离

工具代码由 AI 生成，发布后却面向工作台内所有同事运行，因此浏览器端与服务端分别做了隔离：

- **前端隔离（受限 `iframe`）**：[ToolApp.tsx](../../../frontend/src/pages/LocalTools/market/ToolApp.tsx) 将工具界面渲染在不带 `allow-same-origin` 的 `iframe` 中，配合严苛 CSP 禁止页面读取主站登录态或直连任意网络。界面只通过注入的 [sdk.js](../../../frontend/src/pages/LocalTools/market/sdk.js)（`window.toolSDK`）把参数和文件经 `postMessage` 交给宿主页面，再由宿主校验来源后代发 `POST /api/tool-apps/:id/invoke`。
- **后端隔离（`tool-app` 专用沙箱）**：复用 [Sandbox Broker](../../../sandbox/sandbox_broker/docker_runner.py)，但比普通 Agent 沙箱更严格：

| 隔离项 | 普通 Agent 沙箱（`bash` / `python`） | 工具市场沙箱（`tool-app`） |
| --- | --- | --- |
| **网络** | 按部署配置可经代理访问外部 | **强制 `--network none` 彻底断网** |
| **文件挂载** | 读写挂载当前工作区 `/workspace` | **不挂载工作区**，仅只读挂载 `/tool` 构建目录 |
| **运行与限额** | 工作区内执行任意命令 | 私有 `/tmp` 运行固定 Python 入口；单次上限 18 MiB / 60s，用完销毁 |

## 3. 当前边界与资料入口

- **当前仅支持 Python 后端操作（`server-job`）**：设计稿中预留的纯前端 `browser-worker` 暂未启用。
- **依赖新版沙箱**：部署环境需启用支持 `tool-app` 模式的 [sandbox_broker](../../../sandbox/sandbox_broker)，否则预览测试与在线运行会失败。

| 模块 | 路径 | 说明 |
| --- | --- | --- |
| **构建助手与 Skill** | [tool-app-builder.yaml](../../../agent-config/agents/tool-app-builder.yaml) · [SKILL.md](../../../agent-config/skills/tool-app-builder/SKILL.md) | 专用构建助手定义、工具白名单与创作规范 |
| **服务端编排** | [toolApps.ts](../../../server/endpoints/toolApps.ts) · [server/services/toolApps/](../../../server/services/toolApps) | 个人工坊入口、受限打包、预览/发布/调用与定时清理 |
| **前端市场与宿主** | [Market.tsx](../../../frontend/src/pages/LocalTools/market/Market.tsx) · [ToolApp.tsx](../../../frontend/src/pages/LocalTools/market/ToolApp.tsx) | 市场列表、「我的预览」、`iframe` 宿主与 `toolSDK` |
| **详细规范（L3）** | [tool-market.md](../../design/tool-market.md) · [tool-package-v1.md](../../design/tool-package-v1.md) | 完整产品设计、清单字段与限额细节 |

---

**上一篇**：[← 开源成分与技术栈清单](open-source-stack.md) ｜ **下一篇**：[端侧生态洞察 →](device-service-insights.md)
