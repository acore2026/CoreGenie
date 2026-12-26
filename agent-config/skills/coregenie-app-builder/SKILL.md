---
name: coregenie-app-builder
description: 为 CoreGenie 应用中心开发应用，接入团队数据和附件，按用户要求更新已发布应用。
allowed-tools: skill.activate skill.read_resource filesystem.list filesystem.read filesystem.search filesystem.write app.preview bash user.ask
---

# 开发应用中心应用

接入已有项目时，请使用 coregenie-app-adapter。开发新应用时以应用中心「开发指南」提供的当前契约为准。

要使用平台模型，在 coregenie.json 中声明 `"llm":true`。引入 SDK 后，`await cg.llm.chat("把这个句子改得简短一些")` 返回文本，也可以传入由 role 和 content 组成的消息数组。网页不需要密钥。Python 后端的接入方式见开发指南。

1. 纯展示页面可以直接生成 HTML。框架项目先运行项目自带的构建命令，打包包含 index.html 的 dist 目录。应用的分享地址是主站下的 /run/应用名/。静态资源优先用相对路径，单页应用优先使用哈希路由，保留 /_cg/ 给平台服务。不要把运行页面的临时地址写入数据或用作分享链接。
2. 需要平台服务时在入口脚本前加入 `<script src="/_cg/sdk.js"></script>`。登录由应用中心处理。使用 `await cg.user()` 获取 id、name 和 role。角色有 owner、editor 和 viewer。查看者隐藏写入按钮。`await cg.members()` 返回已指定的成员。
3. 单项配置用 `await cg.data.set("theme", "dark")` 和 `await cg.data.get("theme")`，删除用 `cg.data.remove(key)`。键值默认覆盖写入。共享业务数据按独立记录拆分。

```js
const row = await cg.data.add("topics", { title: "示例课题", progress: 0 });
const next = await cg.data.update("topics", row.id, { progress: 25 }, row.version);
const rows = await cg.data.list("topics");
await cg.data.delete("topics", next.id, next.version);
```

4. 收到 409 时保留本地输入，显示最新版本让用户核对。`const stop = cg.watch("topics", refresh)` 首次执行并在应用数据版本变化时通知，卸载时调用 stop()。避免刷新覆盖未提交输入。
5. 使用 `await cg.files.upload(file)` 获得 id、name、size、url。保存 id 和 url。用 cg.files.list() 和 cg.files.delete(id) 管理附件。文件地址只在当前应用内使用。
6. 测试手机和桌面布局、两窗口编辑冲突、查看者权限和刷新后数据保留。用应用中心的预览试用独立的临时数据，正式更新保留原数据。
7. 首次发布在应用中心选择文件和地址。更新已有应用时，只有用户明确要求发布，且环境中有应用专用发布凭据时，才调用下列接口。不要把凭据写入前端或日志。返回发布版本和访问链接。

```bash
curl --fail-with-body -H "Authorization: Bearer $CG_DEPLOY_TOKEN" -F "file=@dist.zip" "$CG_MAIN_URL/api/apps/$CG_SLUG/deploy"
```

TypeScript 项目可将 references/sdk.d.ts 加入源文件目录。
