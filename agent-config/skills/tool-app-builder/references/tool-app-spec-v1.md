# CoreGenie Tool App 构建规范 v1

给工具构建 Agent：根据用户的需求，交付一个能由 CoreGenie 加载、调用和测试的**源码包**。你负责界面、业务代码和样例。平台负责构建、运行沙箱、保存版本和发布。本文定义 v1 作者接口。当前市场可发布 React 界面和 Python server-job 组合的工具。

## 1. 交付物

在包根目录提供 `tool.json`、一个默认导出 React 组件的 TSX 文件，以及 `tests/cases.json`。把每个需要独立验证的业务动作写成一个具名 operation，例如 `compare`、`generateReport`。每个 operation 对应一个函数，可以导入包内其他模块。目录可以按工具规模扩展，入口路径由清单指定。

界面可以是表格、画布、图表、多步骤编辑器或文档预览。筛选、选中行等交互状态放在 React。生成文件、计算结果等业务行为通过 operation 暴露。v1 为 operation 预留以下运行位置。当前发布到市场的 operation 使用 server-job，browser-worker 留待平台接入。

| runtime | 入口约定 | 适用场景 |
| --- | --- | --- |
| `server-job` | `backend/file.py#function`，Python 函数签名为 `def function(data, ctx)` | 自定义算法、批处理、需要 Python 库或服务器算力的操作。平台在一次性沙箱执行。 |
| `browser-worker` | 指向 TS 模块，默认导出 `async (data, ctx) => result` | 数据留在浏览器、需要本地响应的处理。操作在 Worker 中执行，DOM 渲染放在 React。 |

所有路径相对包根目录。交付源码目录，传输需要单文件时可打成 ZIP，让 `tool.json` 位于 ZIP 根目录。工作台按工作区和源码目录分配稳定的工具 ID。工具改名时修改清单标题，继续使用同一个源码目录。新增工具请提供静态 SVG、PNG 或 WebP 图标，例如在清单中写 `"icon":"assets/icon.svg"`。平台生成 96 像素缩略图，省略时使用固定默认图标。

## 2. 名单对比工具示例

这个工具比较两份名单。每行一个名称，去除首尾空白、忽略空行和重复项，按名称排序。返回新增和移除的名称。两份名单都为空时，给出可纠正的输入错误。

### `tool.json`

```json
{
  "formatVersion": 1,
  "title": { "zh": "名单对比", "en": "Compare lists" },
  "summary": { "zh": "比较两份名单，列出新增和移除的名称。", "en": "Find names added to or removed from a list." },
  "ui": "ui/App.tsx",
  "operations": {
    "compare": {
      "runtime": "server-job",
      "entry": "backend/lists.py#compare",
      "inputSchema": {
        "type": "object",
        "required": ["before", "after"],
        "properties": {
          "before": { "type": "string" },
          "after": { "type": "string" }
        }
      },
      "outputSchema": {
        "type": "object",
        "required": ["added", "removed"],
        "properties": {
          "added": { "type": "array", "items": { "type": "string" } },
          "removed": { "type": "array", "items": { "type": "string" } }
        }
      }
    }
  }
}
```

`formatVersion: 1` 默认使用 SDK v1；`server-job` 默认使用工作台提供的 `python-3.12` profile。只有需要选择另一个已提供的 profile 时才填写 `profile`。输入输出采用 JSON Schema，可以像示例一样内联，也可以将字段值设为包内的 `.json` 文件路径。v1 基本类型为 object、array、string、number、integer、boolean 和 null，支持 properties、required、additionalProperties、items、enum，以及下文的 FileRef 引用。构建时指出不支持的运行位置、字段约束或依赖，附上对应文件和字段位置。

### `backend/lists.py`

```python
def names(text):
    return {line.strip() for line in text.splitlines() if line.strip()}


def compare(data, ctx):
    before = names(data["before"])
    after = names(data["after"])
    if not before and not after:
        raise ctx.input_error("请至少填写一份名单。", field="before")
    return {"added": sorted(after - before), "removed": sorted(before - after)}
```

### `ui/App.tsx`

```tsx
import { useState, type FormEvent } from "react";
import "./App.css";
import type { ToolProps, OutputOf } from "@coregenie/tool-app";

export default function App({ sdk }: ToolProps) {
  const [before, setBefore] = useState("");
  const [after, setAfter] = useState("");
  const [result, setResult] = useState<OutputOf<"compare"> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const en = sdk.locale === "en";

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setResult(null);
    try {
      setResult(await sdk.start("compare", { before, after }).result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="compare-lists" onSubmit={submit}>
      <fieldset disabled={busy}>
        <label>{en ? "Before" : "原名单"}
          <textarea value={before} onChange={e => setBefore(e.target.value)} />
        </label>
        <label>{en ? "After" : "新名单"}
          <textarea value={after} onChange={e => setAfter(e.target.value)} />
        </label>
        <button type="submit">{busy ? (en ? "Comparing…" : "正在比较…") : (en ? "Compare" : "比较")}</button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {result && <section aria-live="polite">
        <p>{en ? "Added" : "新增"}：{result.added.join("、") || "—"}</p>
        <p>{en ? "Removed" : "移除"}：{result.removed.join("、") || "—"}</p>
      </section>}
    </form>
  );
}
```

`@coregenie/tool-app` 由作者 SDK 提供。构建器从当前包的 schemas 生成 `InputOf<操作名>` 和 `OutputOf<操作名>`。React 由 profile 提供。可拆分组件、引入本地 CSS 和静态资源。额外依赖从工作台随规范提供的 profile 清单中选择；需要清单以外的库时，在交付说明里点明依赖及用途。

### `ui/App.css`

```css
.compare-lists fieldset,
.compare-lists label {
  display: grid;
  gap: 0.5rem;
}
```

### `tests/cases.json`

```json
[
  {
    "name": "去重、忽略空行并列出双向变化",
    "operation": "compare",
    "input": { "before": "A\n B \nA\n", "after": "B\nC\n" },
    "expect": { "result": { "added": ["C"], "removed": ["A"] } }
  },
  {
    "name": "两份名单均为空",
    "operation": "compare",
    "input": { "before": "", "after": " " },
    "expect": { "error": { "code": "INVALID_INPUT", "field": "before" } }
  }
]
```

## 3. 调用、文件和错误

**调用。** UI 使用 `sdk.start(name, input)`。它立即返回 Run，包含字符串 `id`、Promise `result`、`cancel()` 和 `onProgress(listener)`。订阅方法返回取消订阅函数。进度事件为 `{message, completed?, total?}`。成功时获得符合 outputSchema 的 JSON；失败时 Promise 抛出带 `code`、`message`、可选 `field` 的 Error。业务输入错误使用 `INVALID_INPUT`；平台还可返回 `FAILED`、`TIMEOUT`、`CANCELLED`、`UNAVAILABLE`。界面显示具体原因，保留用户输入以便修改或重试。

**文件。** 在 schema 中用 `{"$ref":"coregenie://FileRef"}` 表示文件。运行时值为 `{id, name, mediaType, size}`，其中 id 由平台签发。UI 调用 `sdk.pickFiles({accept: [".csv"], multiple: false})` 获得 FileRef 数组，取消选择会返回空数组。将引用作为 operation 输入；输出中的引用可交给 `sdk.saveFile(ref)` 下载。文件引用也可以直接传给同一用户获准调用的下一步操作。

| 用途 | Python 沙箱 | 浏览器 Worker |
| --- | --- | --- |
| 读取输入文件 | `with ctx.open_binary(ref) as stream` 或 `with ctx.open_text(ref, encoding="utf-8") as stream` | `await ctx.readFile(ref)` 返回 Uint8Array |
| 生成结果文件 | `with ctx.create_output(name, media_type) as out`，调用 `out.write(bytes)`，关闭后返回 `out.ref` | `await ctx.writeFile(name, mediaType, bytes)` 返回 FileRef |
| 报告进度 | `ctx.progress(message, completed, total)` | `ctx.progress({message, completed, total})` |
| 指出输入错误 | `raise ctx.input_error(message, field="列名")` | `throw ctx.inputError(message, "列名")` |

**运行边界。** 一个后端 operation 是一次独立调用。临时文件可在调用内使用，跨调用数据通过返回值和文件引用传递。默认沙箱关闭外网，提供所选 profile、本次输入文件、临时空间和输出目录；时限由平台管理。选文件送往后端时，工作台统一提示文件去向。普通计算和文件读写沿用这些默认值，作者无需为每一步编写权限配置。如果需求依赖外网、持久数据库或其他宿主能力，先检查平台是否提供相应扩展。

## 4. Agent 的测试与交付

1. 从需求中确定主要操作和至少一个有判别力的输入输出示例。遇到会改变计算结果的歧义，记录采用的规则或向作者确认。
2. 编写清单、入口和测试。测试服务按 `tests/cases.json` 调用真实 operation。每条用例在 `expect.result`、`expect.error` 和 `expect.files` 中选择一种断言；结果按 JSON 值深比较，错误按列出的字段匹配。文件输入可用 `{"$fixture":"fixtures/sample.csv"}`，测试服务在调用前将其换为 FileRef。
3. 对返回文件的操作，可在用例中使用 `expect.files` 替代 `expect.result`，例如 `{"files":[{"at":"/report","name":"totals.csv","text":"team,count\nA,2\n"}]}`。`at` 是输出中的 JSON Pointer；校验输出 schema 后，测试器读取该 FileRef，对照声明的文件名和 UTF-8 文本。二进制文件可将 `text` 换为 `sha256`；若文件包含变化的时间戳等元数据，从工作台测试服务取回输出文件，用程序解析并验证有业务意义的内容。
4. 使用工作台提供的构建和测试入口验证同一份包。可通过测试服务直接提交操作与输入、检查返回文件，或在测试浏览器里挂载 UI 并检查结果区域。交付时报告包入口、主要操作、测试结果和仍需验证的部分。工作台尚未提供某个入口时，明确区分已经运行的源码测试与待运行的平台测试。

## 5. 扩展约定

增加业务功能时，在 `operations` 中添加新名字，或添加可选输入字段并保留默认行为。新增运行语言由平台增加 runtime 或 profile，UI 继续通过 `sdk.start` 调用。工具作者仅在使用新能力时增加相应声明。改变已有操作的必填输入、结果含义或字段类型时，使用新操作名或发布新的不兼容版本。只有包的读取或调用规则发生不兼容变化，平台才提升 `formatVersion`。

## 工作区、预览与发布

在工作区选择「工具应用构建助手」。Agent 把源码放在 `/workspace/tool-apps/<name>/`，调用 `tool_app_preview({directory:"tool-apps/<name>"})`。平台打包 React 界面并在断网的一次性 Python 容器中运行所有用例。每个 operation 至少提供一条用例。结果含 `toolId`、`build`、通过数和作者预览链接。源码 ZIP 可按需导出，运行直接读取准备好的目录。

点击预览页的「发布到市场」，或要求 Agent 调用 `tool_app_publish({toolId,build})`。同一工具下一次发布会更新原卡片，市场链接始终为 `/tools/apps/<toolId>`。工具箱的「我的预览」可以重新打开、更新或下架。预览失败时可以继续打开上次成功的构建。

当前市场 profile 允许 React、React DOM、包内 TS/TSX/JS、CSS 和静态资源。SDK 类型导入在编译时擦除，尚无按 schema 生成的静态类型检查。Python 输入和返回值在运行时按 schema 校验。单次操作限时 60 秒，输入和输出文件分别合计最多 12 MiB，临时文件引用在当前工具页面有效。UI 的取消会停止等待结果，已启动的服务器调用受沙箱时限约束。当前 SDK 可显示运行状态，Python 进度消息写入沙箱诊断。需要实时分段进度、长任务、外网或浏览器 Worker 时，应向作者说明当前 profile 的能力。
