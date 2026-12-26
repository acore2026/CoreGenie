# 本地与远端部署隔离

## 公司网络与部署环境

公司网络分为黄区、绿区和蓝区。黄区和绿区属于公司内网，蓝区属于公司外网。

在公司内网，黄区用户只能直接访问黄区服务器，无法直连绿区服务器。由于黄区和绿区的服务器可以互通，项目在黄区用一台服务器做端口转发。

| 环境 | 部署位置 | 访问方式 |
| --- | --- | --- |
| 开发环境 | 蓝区的一台公有云服务器 | 通过服务器的公网 IP 访问 |
| 生产环境 | 绿区服务器 | 黄区用户 → 黄区服务器（端口转发）→ 绿区服务器 |

![开发和生产环境的访问路径与发布流程](help/diagrams/network-zones.svg)

## 日常开发与发布

1. 在蓝区的开发环境中修改代码并验证功能。
2. 验证通过后发布新版本。
3. 在绿区服务器上[更新生产环境](#更新已有安装)。黄区服务器只负责端口转发，无需部署应用。

## 本地与远端的配置差异

同一份代码用于两种部署。只同步代码和前端产物，不复制远端数据库、账号、密钥或 `.env`。

| 配置 | 本地安装 | 华为 IDaaS 安装 |
| --- | --- | --- |
| `COREGENIE_AUTH_MODE` | `local`（不设置也使用本地认证） | `idaas` |
| `COREGENIE_IDAAS_CONFIG_FILE` | 不需要 | 指向该安装自己的 JSON 密钥文件 |
| 账号、注册、原有 SSO | 保持现有配置 | 关闭本地登录，走 IDaaS |
| 宿主机端口 | 保持现有映射；Compose 可用 `APP_PORT` | 独立设置，必须与 IDaaS 注册端口一致 |
| 数据库、向量库、模型地址 | 保持本地配置 | 保持远端配置 |
| 代理、额外 CA | 按本地网络配置 | 需要 SWG 时显式配置 |

`COREGENIE_AUTH_MODE=local` 不会读取 IDaaS 密钥文件，也不把本地用户转成 OAuth 用户。OAuth 相关数据库迁移只新增可空字段和会话表，不修改现有用户或内容。

需要代理时才配置 `HTTP_PROXY`、`HTTPS_PROXY`、`NO_PROXY` 和 `NODE_USE_ENV_PROXY=1`；需要私有 CA 时才挂载证书并设置 `NODE_EXTRA_CA_CERTS`。不要直接复制另一台机器的网络参数。

本地代理访问 3GPP 出现 `ECONNRESET`、但直连已验证可用时，可在下方部署命令追加 `--no-proxy-append '3gpp.org,.3gpp.org'`。脚本合并已有 `NO_PROXY`、`no_proxy` 并同时追加域名，不更换代理地址；默认不追加。此例不适用于必须经 SWG 出网的远端环境。

## 下载镜像部署（v1.15.3）

镜像：`ghcr.io/acore2026/coregenie:1.15.3`，支持 x86_64（amd64）。无需拉取源码或本地构建。先下载脚本：

```bash
curl -fL --retry 3 -o deploy-image.sh \
  https://github.com/acore2026/CoreGenie/releases/download/v1.15.3/deploy-image.sh
```

### 更新已有安装

在 Docker 宿主机执行，需要 Docker 和 Node.js 18+，使用默认本地 Docker socket：

```bash
# 默认更新主应用、正在运行的沙箱 broker 和通用运行镜像
bash deploy-image.sh

# 指定具体提交、版本号，或仅更新主应用
bash deploy-image.sh update-all sha-<commit>
VERSION=1.15.5 bash deploy-image.sh update
```

在生产机不拉源码时，也可以直接通过管道一键更新到 `master` 最新镜像：

```bash
curl -fsSL https://raw.githubusercontent.com/acore2026/CoreGenie/master/scripts/deploy-image.sh | bash
```

脚本自动复用同目录或下载对应版本的更新工具，拉取镜像后才停止旧容器。保留挂载、网络、代理、端口、启动命令、认证方式和数据目录。默认拒绝中断正在运行或排队的 Agent 任务（确认可中断时可加 `ALLOW_RUNNING=1`）。健康检查失败会恢复旧容器。

**不备份数据库或文件。** 更新工具只保存权限为 600 的容器配置和部署记录，默认放在宿主机临时目录，可用 `STATE_DIR=/absolute/private/directory` 指定新的空目录。记录含环境变量，请按私密配置保管。旧容器保留为 `anythingllm-before-时间戳`；容器恢复不会回滚数据库迁移。

### 首次安装

```bash
bash deploy-image.sh install
```

默认端口为 7555，数据保存在 `anythingllm-storage` Docker 卷，`.env` 保存在当前目录的 `coregenie-config/`。容器内默认用户 UID 为 1000，需要能读写配置文件。可通过 `HOST_PORT`、`STORAGE_VOLUME`、`CONFIG_DIR` 调整，或用 `ENV_FILE=/absolute/path/coregenie.env` 指定现有配置文件。

此入口安装 SQLite 基础版，不安装代码执行沙箱。已有安装更新时保留原 PostgreSQL、沙箱和其他服务连接配置。

### 首次安装并启用 OAuth

镜像包含华为 IDaaS OAuth 功能，密钥由每个安装自行提供：

```bash
IDAAS_CONFIG_FILE=/absolute/path/idaas.json bash deploy-image.sh install
```

脚本以只读方式挂载该文件，并设置 `COREGENIE_AUTH_MODE=idaas` 和容器内 `COREGENIE_IDAAS_CONFIG_FILE`。JSON 文件需要以下字段（示例值须替换）：

```json
{
  "hostname": "aicore.tool.huawei.com",
  "clientId": "your-client-id",
  "clientSecret": "your-client-secret",
  "environment": "production",
  "secondaryClient": {
    "hostname": "aicore-y.tool.huawei.com",
    "clientId": "your-secondary-client-id",
    "clientSecret": "your-secondary-client-secret"
  }
}
```

`environment` 支持 `production` 和 `beta`。CoreGenie 按浏览器访问入口的协议、主机和端口生成回调，路径固定为 `/api/auth/idaas/callback`。只有配置的域名可以登录。每个域名的完整回调地址（包括使用的非默认端口）须登记到对应的 IDaaS 客户端。单入口安装可省略 `secondaryClient`。旧配置缺少 `hostname` 时沿用 `redirectUri` 的主机名，两者都省略时使用 `aicore.tool.huawei.com`。

两套客户端须属于同一 IDaaS 身份环境，并为同一员工返回相同的租户与用户 UUID。两个入口都使用主客户端原有的账号映射，保留同一用户的工作区、角色及停用状态。

若反向代理终止 HTTPS 或改写 Host，在上述 JSON 中设置 `"trustedProxyIps": ["代理的实际 IP"]`，填写直接连接 CoreGenie 的代理 IP 地址。代理须覆盖客户端传入的 `X-Forwarded-Host`、`X-Forwarded-Proto` 和 `X-Forwarded-Port`，传递单一的公开入口地址和协议；非默认端口可包含在主机头中或由端口头传递。直连或仅进行端口转发时无需此配置。

配置文件需允许容器用户 UID 1000 读取。已有 OAuth 安装直接运行 `update`，会保留原文件挂载和认证环境变量。

### 使用自行构建的镜像

```bash
node scripts/deploy-existing-container.cjs \
  --image anythingllm:your-tested-build \
  --container anythingllm
```

可显式传入 `--auth-mode local|idaas` 覆盖认证模式；只有接受中断任务时才传入 `--allow-running`。`--no-proxy-append` 适用于已确认需要直连的域名。不会自动修改代理或域名。

单独构建部署用前端时，使用 `cd frontend && VITE_API_BASE=/api yarn build`，避免开发环境 `.env` 中的 `localhost:3001` 被写入正式页面。

首次切换新认证模式前，应测试账号登录。检查 `/api/auth/config`：本地应返回 `{"provider":"local"}`。同时检查公共知识库、工作区和聊天记录仍在。

不要把远端的一次性 `reset-old-data`、账号迁移、知识库恢复脚本加入部署入口。`pull-and-update-from-ghcr.sh` 是既有远端专用脚本，带特定代理默认值，不用于保留本地配置的更新。

## 企业代理与可信证书

应用服务器请求会议列表，执行沙箱下载提案，两者需要分别配置网络。
从 1.15.3 起，部署脚本支持可选的代理配置文件与 CA 挂载。同一份业务镜像可用于直连或企业代理环境。

将代理设置保存在部署机上的私密文件，例如 `/absolute/private/network.env`，权限设为 600：

```dotenv
HTTP_PROXY=http://proxy.example:8080
HTTPS_PROXY=http://proxy.example:8080
http_proxy=http://proxy.example:8080
https_proxy=http://proxy.example:8080
NO_PROXY=localhost,127.0.0.1,::1,internal-model-host
no_proxy=localhost,127.0.0.1,::1,internal-model-host
```

按本机实际路由补充内部模型服务、数据库和认证服务地址。凭据需要 URL 编码；不要提交此文件。
CA 文件须为包含公共根与企业根的 PEM 证书集合，例如已经配置好企业信任的宿主机
`/etc/ssl/certs/ca-certificates.crt`。无需把企业证书或代理凭据写进镜像。

更新现有主应用：

```bash
NETWORK_ENV_FILE=/absolute/private/network.env \
CA_BUNDLE_FILE=/etc/ssl/certs/ca-certificates.crt \
bash deploy-image.sh update
```

`install` 也接受这两个选项。代理在 Node 启动前注入，并启用 `NODE_USE_ENV_PROXY=1`；
CA 以只读方式挂载，通过 `NODE_EXTRA_CA_CERTS` 加载。已有 OAuth、端口、数据卷和内部服务配置保留。

更新已安装的执行沙箱 broker：

```bash
NETWORK_ENV_FILE=/absolute/private/network.env \
CA_BUNDLE_FILE=/etc/ssl/certs/ca-certificates.crt \
bash deploy-image.sh update-broker
```

使用支持通用镜像的新版部署脚本时，`update-broker` 和 `update-all` 会为运行中的沙箱拉取同一标签的 `ghcr.io/acore2026/coregenie-sandbox-broker` 和 `ghcr.io/acore2026/coregenie-sandbox`。可用 `BROKER_IMAGE`、`SANDBOX_IMAGE` 指向内网仓库。脚本先在禁网容器中检查 Python 依赖，检查失败时不会切换服务。检查通过后按镜像 ID 启动，保留工作区挂载和并发限制。旧版脚本需同步更新。`update` 仅更新主应用。

Broker 本身禁网。代理和只读 CA 只传给 Agent 执行容器。应用中心和日常工具的临时容器保持禁网。检测到运行中任务或执行沙箱时会拒绝替换 Broker。若新容器启动失败，脚本会恢复对应的旧容器。部署完成后在「应用中心 → 导入已有项目 → 检查 Python 环境」验证实际调用。

后续不传这两个选项时，更新继续保留已配置的网络和证书挂载。如更换证书内容，
重新运行更新以确保 Node 等进程重新加载信任。

源码部署首次创建容器也可设置 `ANYTHINGLLM_CA_BUNDLE`、`SANDBOX_CA_BUNDLE`
和 `SANDBOX_NO_PROXY`；已有安装优先使用上述保留配置的更新命令。
