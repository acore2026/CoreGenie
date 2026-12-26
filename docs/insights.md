# 端侧生态洞察部署与维护

[功能说明](help/architecture/device-service-insights.md) · [公司网络与部署环境](deployment-profiles.md)

## 发布前准备

两端使用同一版本的前后端和 Prisma 迁移。按现有部署流程执行数据库迁移，新增的两张表分别保存本环境的订阅和批注。复用原有的持久化目录。黄区的转发服务器无需安装应用或采集任务。

| 配置 | 蓝区 CoreGenie | 绿区 CoreGenie |
| --- | --- | --- |
| `INSIGHTS_MODE` | `blue` | `green` |
| `INSIGHTS_BLUE_URL` | 留空 | 绿区可访问且证书可信的蓝区 HTTPS 站点根地址 |
| `INSIGHTS_SYNC_TOKEN` | 通过部署密钥配置注入 | 注入相同的专用随机密钥，至少 32 个字符 |

也可用 `INSIGHTS_SYNC_TOKEN_FILE` 指向容器内只读的密钥文件。指定文件后优先读取文件，文件不可读时拒绝同步。

未设置模式时不主动同步，也不提供导出。认证模式和网络分区独立配置。密钥只能放在服务端，不要使用员工令牌、模型密钥或把值写入前端。绿区需要获准访问蓝区 HTTPS 站点，按部署环境配置企业代理和 CA，不能关闭证书校验。蓝区出口只允许拉取已生成的内容，不需要开放数据库、文件卷或反向访问绿区。

## 蓝区每天执行一次

当前蓝区主机使用 [systemd 服务](../scripts/insights/coregenie-insights.service) 和[定时器](../scripts/insights/coregenie-insights.timer)。服务读取蓝区已有的模型配置，调用 Node.js 24 执行仓库源码，不依赖浏览器或登录会话。服务以存储卷属主身份运行，输出目录为宿主机的 `/root/anythingllm/insights`，对应容器内的 `$STORAGE_DIR/insights`。保持仓库依赖、Skill 资源和服务路径可读。其他主机需要按实际安装调整路径、UID 和时区。

```bash
systemctl list-timers coregenie-insights.timer
journalctl -u coregenie-insights.service -n 30 --no-pager
systemctl start coregenie-insights.service
```

每天北京时间 07:30 启动。停机错过的任务由持久化定时器补跑。任务失败后间隔 15 分钟重试，2 小时内最多启动 3 次。当天已经成功发布时再次运行会直接退出。不要同时配置另一个写入同一目录的采集任务。

[来源配置](../agent-config/skills/device-service-insights/references/daily-sources.json) 中无 links 字段时按 RSS 读取文章地址，否则使用 HTML 链接选择器。body 指定公开正文。新增来源时同步检查[采集器](../server/services/insights/collect.ts)中的允许域名、日期格式和正文解析，并补充样本测试。公众号与开源项目可以后续分别增加订阅或版本发布适配，当前每日任务只读清单中的站点。按需 Agent 调研另有公众号检索工具。

## 绿区同步与推送目标

绿区启动时立即请求一次，之后每 30 分钟携带 Bearer 密钥请求蓝区 `GET /api/insights/export`。有效快照只含版本、发布时间、来源统计和文章，先验证再原子替换本地 `feed.json`。订阅、批注、账号及调研对话均不参与同步。上线后比较两端页面的更新时间、新闻链接与来源统计，再在绿区添加批注，确认蓝区看不到。若时间长期未更新，先看蓝区任务日志，再查绿区网络、HTTPS 证书、权限与服务日志。

后续推送由绿区执行。目标是按周期、内容范围和阅读视角生成摘要，附原文及内网入口。同一目标、同一周期只发一次，失败可重试。默认不带批注。个人订阅不能自动代表群成员同意接收消息。接入前需确认公司允许的机器人类型、群管理员授权、收件人映射、消息格式和频率限制。当前仅保存站内偏好，尚无外发任务。
