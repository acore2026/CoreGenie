# CoreGenie 应用中心

在主站打开 `/apps`。生成或导入后，先检查改动并打开预览。确认应用能用后，填写名称、地址和访问范围，点击「确认发布」。

- 选「导入已有项目」上传单个 HTML 或项目 ZIP。单次上传不超过 100 MB，解压后不超过 256 MB、5000 个文件。Vue 和 React 工程请先在本地构建，再打包 dist 目录。
- 选「用 AI 创建应用」描述页面和功能，生成后可下载项目包继续修改。
- 打开「开发指南」，复制开发提示词给外部编程助手，或下载标准 PPT 示例直接导入。要体验自动适配，可下载 Windows 示例，导入时勾选「用 AI 适配已有项目」，打开预览后输入标题并生成 PPT。

### 导入时会发生什么

纯 HTML 和已经带有 `coregenie.json` 的项目直接走本地校验。对于没有描述文件的 Python 等项目，勾选 AI 适配后，平台会把部分文件名、启动脚本和源码发给平台模型。请在上传前移除凭据和敏感资料。AI 在副本上生成描述文件、按需修改源码，验证失败时可根据错误再修复一次。平台不会运行 start.bat。关闭 AI 后可用本地规则识别常见入口。

描述文件放在 ZIP 根目录，可有一层外部文件夹。当前版本为 1。[校验代码](../server/services/apps/contract.ts)生成 JSON Schema，[应用规范](../agent-config/skills/coregenie-app-adapter/references/contract.md)和 Schema 同时用于开发提示词和[适配 Skill](../agent-config/skills/coregenie-app-adapter/SKILL.md)。

| 运行方式 | 项目要求 |
| --- | --- |
| `static` | `publicDir` 指向含 index.html 的目录，包根目录写 `.` |
| `python-job` | 设置函数入口，如 `main:run`。页面向 `/api/run` 提交 JSON，函数返回 JSON 可序列化值或文件内容 |
| `python-web` | 设置入口和端口，如 Flask 或 FastAPI 的 `main:app`、8000。也可用读取 PORT 的入口脚本。支持同源 GET 和 POST |

Python 项目在根目录放 requirements.txt，网页放在独立的公开目录。声明至少一条接口测试，使用 python-pptx 时需有 `pptx: true` 的下载测试。导入时会在沙箱中检查依赖、启动入口并执行测试。每个后端请求在独立、断网的容器中运行，最长 60 秒，请求和返回内容各不超过 12 MB。文件请在同一次请求中生成并返回。需要持久保存的数据和附件，使用浏览器端 SDK。当前不支持常驻进程、Windows Office 自动化或临时联网安装依赖。

### 使用平台模型

在「开发指南」下载「一句话改写」，再导入 ZIP 试用。该示例使用 Python 调用平台模型。也可登录后下载 `GET /api/apps/example?llm=1`。

建议在 `coregenie.json` 中设置 `"llm": true`。没有声明时，平台会在导入时识别常见的环境变量引用、Python 的 openai 导入和网页的 `cg.llm` 调用。设置 `"llm": false` 可明确关闭。已发布的旧版本需要通过「更新应用」重新导入才能启用。

本地开发时可以用自己的环境变量。上传前请移除个人密钥，尤其是写在源码和配置文件里的值。平台会忽略 .env 文件，并在发现常见的明文密钥时提示修改。Python 后端每次启动时获得以下变量，同时提供对应的 `OPENAI_` 前缀变量。

| 变量 | 在平台中的值 |
| --- | --- |
| `LLM_API_KEY` | 当前沙箱运行期间有效的临时凭据 |
| `LLM_BASE_URL` | 沙箱内的 OpenAI 兼容接口地址，已含 /v1 |
| `LLM_MODEL` | 平台为应用选定的模型名 |

Python 可参考[可运行示例](../agent-config/skills/coregenie-app-adapter/references/llm.py)。使用 `openai` 1.x 时在 requirements.txt 声明依赖。纯 HTML 引入 `/_cg/sdk.js` 后，直接调用 `await cg.llm.chat("请用一句话介绍核心网")`，返回字符串。也可传入消息数组。

模型服务使用 CoreGenie 的全局 OpenAI 或 Generic OpenAI 配置。管理员可在服务端设置 `APPS_LLM_MODEL` 指定应用使用的模型，需由同一服务商提供。真实密钥和上游地址保留在服务端。即使调用方传入其他模型名，也使用平台选定的模型。应用的预览、接口测试和正式使用都会消耗平台额度。请勿在测试数据中填写敏感内容。

当前支持 `POST /v1/chat/completions` 非流式文本对话。单次最多 100 条消息、共 64000 字符，输出上限 8192 个 token，单次模型等待时间 35 秒。每个应用版本在单个服务进程中每分钟最多调用 60 次。沙箱仍然断网，通过临时 Unix 套接字连接模型服务，运行结束后关闭。

### 开发资源

- [专注时钟](examples/apps/focus.html) 是可直接上传的 HTML。
- [项目看板](examples/apps/project.html) 展示数据列表、进度修改、附件上传和自动刷新。首次创建时没有课题，可手动添加。
- [开发 Skill](../agent-config/skills/coregenie-app-builder/SKILL.md) 包含 SDK 调用和部署示例。[类型声明](../agent-config/skills/coregenie-app-builder/references/sdk.d.ts) 可直接用于 TypeScript 项目。

## 部署

安装依赖后，在 server 目录按现有流程运行 `pnpm exec prisma generate` 和 `pnpm exec prisma migrate deploy`。应用中心沿用当前主站的协议、主机和端口，不需要单独的域名或证书。旧的 APPS_MAIN_URL、APPS_DOMAIN、APPS_LOCAL_PORT 不再参与地址生成。

发布时只需填写应用名对应的地址，例如 `focus`。用户可通过 `/run/focus/` 打开应用。黄区和绿区使用同一个后端时，应用只需发布一次。两个入口生成的链接和二维码分别带上各自的主站地址。跨区分享时，请使用接收方能访问的主站地址，保留相同的路径。此前分享的子域名链接请从应用中心重新复制。

反向代理或端口转发需把 `/run/` 和 `/api/` 一并交给 CoreGenie。静态前端独立部署时，把 `/run/*` 交给前端单页应用处理。应用运行在隔离的浏览器窗口中，通过平台登录检查后获取一小时有效的应用会话。会话到期请刷新页面。请勿记录或分享 `/api/app-runtime/` 下的临时资源地址。

应用内使用相对路径引用文件，单页应用推荐哈希路由。平台兼容常用的根路径资源和 fetch、XHR 调用。应用可以使用 localStorage 的 getItem、setItem、removeItem、clear 等方法保存少量本地设置。浏览器数据按用户、应用和主站入口分开保存，跨区共享数据请用 SDK。

### 检查 Python 环境

打开「应用中心 → 导入已有项目 → 检查 Python 环境」。平台会在禁网的临时容器里试跑一个内置项目，检查 Python 3.12 和 Flask、FastAPI、PPTX、OpenAI SDK 等依赖。无需上传代码或调用模型。成功结果缓存 60 秒，失败后可立即重试。Python 项目导入时也会自动检查，之后再按项目自己的 requirements.txt 和接口用例测试。

Agent、日常工具和应用中心共用一个沙箱运行镜像。每次应用请求仍使用独立容器，只读挂载该版本的项目，不能访问 Agent 工作区。已有安装不再需要额外维护 `coregenie-apps:python312`，也不再读取 `APPS_RUNNER_IMAGE`。

在已运行沙箱服务的 Docker 主机上，使用包含本次改动的发布版本和配套脚本。新版本的三个镜像发布完成后，在仓库根目录执行以下命令。

```bash
bash scripts/deploy-image.sh update-all
```

仅升级沙箱服务和通用运行镜像可用 `bash scripts/deploy-image.sh update-broker`。仅执行 `update` 只更新主站。没有启动沙箱服务的安装需要先启用沙箱。自行构建时使用 `sandbox/Dockerfile` 和 `sandbox/Dockerfile.broker`，首次从旧版迁移可执行 `SANDBOX_REBUILD=true bash start-anythingllm.sh`。离线部署请重新打包并导入这两份镜像。应用调试还需要同步 `agent-config` 中的应用 Skill 和应用调试助手。

当前会话保存在单个服务进程内。多人协作需要启用平台多用户模式。仅在本机试用时可使用单用户模式，此时所有访问者共享同一个身份。

## 使用和维护

- 只有应用所有者能删除应用。打开「我的应用 → 管理 → 概览」，在底部点击「删除应用」，核对名称和地址后再确认。平台会删除应用代码、历史版本、数据、附件和平台内的备份。删除后地址可以重新使用。需要保留的资料请先导出。
- 登录后可用 `GET /api/apps/guide` 获取提示词，`GET /api/apps/example` 下载示例，附加 `?legacy=1` 下载 Windows 版。用 `POST /api/apps` 提交表单，设置 `preview=1`，上传 `file` 并可加 `ai=1`，或用 `idea` 描述新应用。确认发布时用 `previewId` 引用自己的预览，发布时会重新校验。
- 预览创建一个独立的临时应用，不读取正式数据。服务端每小时清理超过 24 小时的预览。
- 应用所有者可在「管理」中更换访问范围，按用户名邀请成员。全员可见时其他用户默认只能查看。应用成员可以是查看者或编辑者。
- 更新时使用「管理 → 概览 → 更新应用」。可在「自动化发布」生成仅限该应用的发布凭据，使用 `POST /api/apps/{slug}/deploy` 上传 file 字段。更换或撤销凭据后旧凭据失效。
- 平台保留最近 10 个代码版本。回滚只切换代码。升级前要检查新旧数据结构是否兼容。
- `cg.data.set` 默认覆盖同名值。多人编辑请使用集合记录和 version。更新冲突返回 409。`cg.watch` 首次执行回调，之后每 3 秒检查一次应用级变更，其他集合或附件更新也可能触发回调。
- 「数据」可查看记录和附件清单、导出记录 JSON、手动备份或恢复。服务启动和每小时检查备份，距上次备份满一天时自动备份。恢复前会自动备份现有数据。恢复后旧页面需重新读取记录版本。
- 发布包、预览包、运行配置、附件和备份位于 `STORAGE_DIR/apps`。Python 代码位于工作区文件系统根目录下的 `.hosted-apps`，默认是 `STORAGE_DIR/anythingllm-fs/workspaces/.hosted-apps`，需和沙箱服务共享。数据快照保留约 30 份，附件按 ID 增量复制。删除附件会移除引用，原文件和备份副本仍占用磁盘。请按需备份 PostgreSQL 和整个存储卷到其他设备。
