---
name: tool-app-builder
description: 在 CoreGenie 工作区内创建、修改和程序化测试 Tool App v1 源码包。使用 Python 沙箱执行后端样例。
allowed-tools: skill.activate skill.read_resource filesystem.list filesystem.read filesystem.search filesystem.write tool_app.preview tool_app.publish bash user.ask
---

# 在工作区构建工具应用

1. 用 read_skill_resource 读取 `references/tool-app-spec-v1.md`。按用户的输入、期望输出和关键业务规则选择 operation。需要计算而用户未指定位置时，优先使用本次能实际运行的 Python server-job。
2. 在 `/workspace/tool-apps/<工具名>/` 建立独立源码目录。先检查已有目录。修改已有工具时读取实际文件并保留其它功能。接收附件时使用附件返回的工作区路径；用合成样例编写可随包分发的测试。
3. 用 filesystem 工具查看、写入文件，或用 bash 建目录、批量写入及修改。按规范提供 tool.json、React 组件、operation 和 tests/cases.json。将工具用到的样式写在包内，并从 React 入口或组件显式导入，例如在 ui/App.tsx 中写 `import "./App.css";`。工具显示在独立页面里，工作台的 Tailwind 类在这里没有对应样式。
4. 调用包内助手。bash 的 cwd 设为激活返回的 skillRoot。以下 APP 代表实际的绝对源码目录，每次 bash 调用都要提供路径。

```bash
python3 scripts/tool_app.py check /workspace/tool-apps/my-tool
python3 scripts/tool_app.py test /workspace/tool-apps/my-tool
python3 scripts/tool_app.py invoke /workspace/tool-apps/my-tool compare --input '{"before":"A","after":"B"}'
```

check 校验清单、入口、schema 和测试文件。test 在当前 Agent 的沙箱中调用真实 Python 函数并核对样例；invoke 可单独复查一个输入。失败时读具体 case 和错误，修复后重跑。只有用户要求下载源码时才运行 `python3 scripts/tool_app.py pack /workspace/tool-apps/my-tool`，返回其输出的固定 ZIP 路径。同一工具再次导出会替换上次的导出。
5. 调用 tool_app_preview，directory 填 tool-apps/<目录名>。它构建 React 界面并在市场运行沙箱里验证同一份源码的全部 operation 用例。若结果含 styleNotice，检查提到的样式文件，补上需要的导入并重新预览。成功后交付返回的预览链接；出错时保留草稿，读诊断后修复。目前市场运行器支持 Python server-job。为新工具提供一个静态 SVG 图标，并在清单中填写 icon。
6. 用户明确要求发布或更新市场时，使用 tool_app_publish，传入此次预览返回的 toolId 和 build，然后交付固定市场链接。也可以由作者在预览页自己点击发布。
