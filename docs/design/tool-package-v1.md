# CoreGenie Tool Package v1

Design proposal for the Tool Workbench, its builder agent, and the runtime that opens tools from the market. The first implementation targets signed-in users on one CoreGenie installation. Examples below define proposed interfaces.

## 1. What the builder agent receives

When an author opens a draft, the workbench gives the builder two inputs.

1. **The platform contract** ships with CoreGenie. A versioned authoring kit contains this package contract, the machine-readable manifest schema, SDK type declarations, a minimal buildable example, a fixture, and a test command. The builder receives the kit matching the draft’s pinned SDK. Generate schema and type documentation from the same definitions used by the loader. A tool packager should be able to complete the example using only the kit.
2. **The tool brief** belongs to one draft. Record the intended users, inputs and outputs, example files or synthetic examples, expected screens and interactions, operations, where data may be processed, and named acceptance cases. The builder derives it from the conversation and asks about consequential ambiguities. The author can inspect and edit it. Keep the current brief alongside the editable source. Sample uploads are private by default.

In this repository the builder would be a predefined agent bound to a builder skill in `agent-config/`. Put human-authored agent guidance in that skill’s references when implementing. Put the versioned machine contract in `packages/contracts/` and generate the kit against it. Marketplace packages live in installation storage. The builder gets draft-scoped read, edit, build, preview, and test operations. Publishing is an authenticated workbench action by the owner.

## 2. What the agent produces

A tool is a package with a React view and a set of named operations. A view can hold transient interaction state such as the selected row, filters, or an unsaved correction. Put behavior that produces a meaningful result in operations so that both a view and a test can invoke it. For a document comparison tool, aligning records and writing the workbook are operations. Sorting the visible table can stay in the view.

| Package member | Contract |
| --- | --- |
| `tool.json` | Required. Format version, SDK major, localized title and summary, UI entry, operations, and requested capabilities. |
| `src/ui.tsx` | Required. Default export is a React component receiving the SDK. The host owns mounting, language, theme, and teardown. Layout, interaction, and component composition are authorable. |
| `src/ops/`, `backend/` and `schemas/` | Each operation names one handler and one JSON Schema for each of its input and output. Bundle local schema references. For v1 use JSON Schema 2020-12 with a documented supported subset and reject unsupported keywords at build time. |
| `tests/` and `fixtures/` | Executable acceptance cases and redistributable sample data. The test service can also mount private author fixtures for a run. |
| `assets/` | Optional package-owned visual assets. Production builds use only declared runtime entries and their approved dependencies. Source, briefs, tests and private uploads have separate storage and access rules. |

**Example manifest for a read-only meeting list comparison**

```json
{
  "formatVersion": 1,
  "sdkMajor": 1,
  "title": { "zh": "会议清单对比", "en": "Compare meeting lists" },
  "summary": {
    "zh": "按 TDoc 编号比较两份清单，标出标题变化。",
    "en": "Compare two lists by TDoc number and show title changes."
  },
  "ui": "src/ui.tsx",
  "operations": {
    "compare": {
      "description": "Match rows by TDoc number and report changed titles.",
      "runtime": "browser-worker",
      "entry": "src/ops/compare.ts",
      "inputSchema": "schemas/compare.input.json",
      "outputSchema": "schemas/compare.output.json",
      "capabilities": ["files.readSelected"]
    }
  },
  "uiCapabilities": ["files.pick"]
}
```

The host assigns a stable tool ID and a build digest. A display-name edit preserves identity. Keep operation keys stable when updating a published tool. Each invocation uses the build that was current when it started. A future incompatible platform SDK needs its own supported major or an explicit rebuild.

### Operation and view interface

The author imports SDK types supplied by the kit. The build generates `Inputs` and `Outputs` maps from the operation schemas and checks the UI and handler against them. The type sketch shows the interface for v1.

```ts
type FileRef = { id: string; name: string; mediaType: string; size: number }
type Progress = { message: string; completed?: number; total?: number }
type Run<T> = {
  id: string
  result: Promise<T>
  cancel(): void
  onProgress(listener: (event: Progress) => void): () => void
}
type ViewSdk = {
  locale: "zh" | "en"
  theme: "light" | "dark"
  pickFiles(options: { accept: string[]; multiple: boolean }): Promise<FileRef[]>
  start<K extends keyof Inputs & keyof Outputs>(op: K, input: Inputs[K]): Run<Outputs[K]>
  saveFile(ref: FileRef): Promise<void>
}
type OperationContext = {
  signal: AbortSignal
  progress(event: Progress): void
  readFile(ref: FileRef): Promise<Uint8Array>
  writeFile(name: string, mediaType: string, bytes: Uint8Array): Promise<FileRef>
}
```

Each browser handler default-exports an async function taking `(input, ctx)` and returning the value declared in its output schema. For the example, input is an object with required `before` and `after` file references. Output is an object with a required `changes` array containing `{tdoc, oldTitle, newTitle}` records. It also contains a required `ambiguous` array of TDoc numbers appearing more than once in either list. That rule is part of this tool’s brief. An export operation would separately declare `files.writeOutput`. Its view would declare `files.save` to offer an explicit user download.

The host resolves file references against the current session, owner and grant. An identifier or filename supplied by the package has no authority on its own. A picker dismissal returns an empty list. Each invocation validates input before scheduling and validates output before exposing the result. Large files travel by scoped handle. The UI and tests see the same operation names and shapes.

The SDK reports a typed error with `code`, user-safe `message`, and optional field path. Define common codes for invalid input, denied capability, unavailable runtime, cancelled run, timeout, handler failure and invalid output. A run finishes exactly once. Cancellation and timeout discard uncommitted outputs, release handles and stop the worker. Progress is advisory. The host owns deadlines, size limits and final state. A browser-local run is scoped to its open session. Closing the page ends it. Durable jobs need a server runtime with separate recovery semantics.

## 3. How CoreGenie builds and loads a tool

1. **Save the draft.** The editor updates the workspace source in place after checking ownership and the expected draft identifier. A test result refers to the build it exercised.
2. **Build in isolation.** A build service validates paths, manifest, schemas, declared capabilities, package sizes and dependencies, then compiles the UI and operation workers. Start with a platform-owned, pinned dependency set including React and document-processing libraries. Build in a disposable environment with package input and temporary output. Use a trusted build command. The output is a file index containing digests and resolved entries, plus a build digest covering the index, manifest, SDK and toolchain identity.
The builder materializes a ready-to-run directory containing static browser assets and backend modules. Preview and publication reuse this directory. Serve static files directly and bind-mount the directory read-only for sandbox jobs. ZIP archives are for import and export. Extract an imported archive once before building.

3. **Resolve and open.** An author preview resolves a private build. A market launch resolves the published release. Both use the same loader, SDK and asset-serving path. The host checks viewer access, runtime compatibility and artifact integrity. An updated listing prompts an old page to refresh before starting another operation. Already running jobs keep their package until completion. A missing or incompatible build produces an actionable launch error.
4. **Mount the view and dispatch operations.** Serve generated UI on an isolated, credential-free origin inside a constrained iframe. The trusted host establishes a session-bound message channel, matches each message to its frame and operation, and validates payloads. Apply a restrictive content and permissions policy, constrain navigation, resource loading and downloads, and expose authorized interactions through the bridge. A worker is a place to run computation. Origin isolation and host policy must also cover the worker and its resources. Give each invocation only the file handles and capabilities it needs. The host owns the picker and final save action.
5. **Dispose.** On close, cancellation, authorization loss or release disablement, stop active sessions as applicable, revoke outstanding grants and collect temporary outputs. Browser-local content stays in the user session. Agent tests use fixtures explicitly available to the test service. Any operation sending selected files to a server must expose that transfer in the tool’s permission summary and at the point of selection.

Version 1 defines two operation runtimes, `browser-worker` and `server-job`. Both use the same invocation interface. The first implementation milestone includes one Python backend operation running under the market job profile described below. CoreGenie’s current agent shell runner mounts a writable workspace and uses the broker’s configured network. Add a distinct broker invocation type for market jobs with platform-enforced isolation.

### Sandboxed backend operations

An author can implement a new algorithm, document pipeline, or multi-step calculation in a backend module. Each invocation runs a named operation from a pinned build. The UI calls `sdk.start(name, input)` and receives the same run interface as a browser operation. All HTTP routing, authentication, scheduling and file delivery belong to CoreGenie. A tool can have several operations and use the output of one as the input to another. Private run outputs stay available to the authorized user until their stated expiry.

**Example operation entry inside the manifest’s operations map**

```json
{
  "summarizeDefects": {
    "description": "Count records per component in a UTF-8 CSV and return the totals.",
    "runtime": "server-job",
    "profile": "python-3.12",
    "entry": "backend/defects.py#run",
    "inputSchema": "schemas/defects.input.json",
    "outputSchema": "schemas/defects.output.json",
    "capabilities": ["files.readSelected"],
    "limits": { "timeoutSeconds": 60, "memoryMiB": 256 }
  }
}
```

The input schema requires one file reference named `file`. The output schema requires a `counts` object mapping component names to positive integer counts. The Python SDK supplies context-managed input streams. A handler may use ordinary Python and the libraries in its build profile.

```python
import csv
from collections import Counter


def run(data, ctx):
    counts = Counter()
    with ctx.open_text(data["file"], encoding="utf-8-sig") as stream:
        rows = csv.DictReader(stream)
        if "component" not in (rows.fieldnames or []):
            raise ctx.input_error("Missing component column", field="file")
        for row in rows:
            component = (row.get("component") or "").strip()
            if component:
                counts[component] += 1
    return {"counts": dict(sorted(counts.items()))}
```

Handlers may also call `ctx.progress(message, completed, total)` and, with `files.writeOutput`, use `ctx.create_output(name, media_type)` to write a file and return a provisional reference. The host imports eligible outputs after process exit and validates the final result before granting access. JSON input and result, bounded progress messages, and diagnostic logs have separate channels. Treat every value from the container as untrusted. The Python API is a convenience for the author. Actual enforcement is outside the process.

**Host execution contract**

1. The workbench binds an authorized session to a release or preview build. Submitting the operation and its input returns a run ID. The host checks its schemas, operation grants and effective quotas. When selected files must move to the server, the host identifies the operation and files and obtains user authorization before staging them. Identical submissions carrying the same caller-scoped idempotency key return the same run; reuse with different input is a conflict.
2. The scheduler persists the job, pins its build and execution image digests, and queues it under per-user and instance concurrency limits. The broker resolves a platform-owned profile and starts one disposable unprivileged container for the attempt. Only its verified backend package and job inputs are mounted read-only. Temporary storage and a quota-limited output area are private to this attempt. The job has a read-only root filesystem, CPU, memory, process, output and wall-time ceilings, and networking disabled for the initial profile. Only the broker holds the container engine socket. Keep application credentials, the CoreGenie database and the user's workspace outside the container.
3. The trusted launcher resolves the declared module and function under the package root. A platform profile defines the interpreter and pinned libraries. Future extra dependencies must resolve and be locked at build time in a separate builder, with the resulting digest included in the tested build. Manifest limits are requests the platform may reject or cap. Tool authors do not supply host paths, ports, image names or container launch commands.
4. The host exposes start, read status/result, follow sequenced events, and cancel through the same authenticated jobs API for every tool. Each call checks the run owner and relevant access scope. Server jobs survive a tab closing. Reopening the tool can reattach by run ID. Terminal states are succeeded, failed, cancelled or timed out. Commit a successful result and its output references together. If cancellation wins the terminal-state race, terminate the attempt and discard its outputs. A worker lease and attempt identifier prevent late results from overwriting the winning state. Initial recovery may mark an interrupted attempt failed and allow an explicit retry.
5. PostgreSQL stores a `tool_runs` row with owner, build, operation, status, timestamps, attempt lease, idempotency key, and restricted input/result references. Store ordered progress separately if reconnection requires replay. Store private file bytes in per-run storage with explicit expiry. Long-lived tool data, if needed later, goes through a host service namespaced by tool and user or workspace. External services and secrets likewise require separately defined host capabilities. The initial profile supports file/data processing with no network or persistent writes outside run outputs.

**First acceptance test.** Have the agent invoke the example on synthetic CSV bytes and assert the exact counts. Invoke it again on a CSV missing the required header and assert a typed input error. Repeat through the actual jobs API and pinned runner. Platform tests cover unauthorized file handles, inaccessible workspace and network, resource limits, cancellation, cleanup, and resuming status after browser reconnect. Publication eligibility includes the runner profile digest and backend test results.

## 4. Where the tool lives

Keep one editable workspace draft and one current market package per tool. Store ownership, the draft location, latest preview build identifier, current market package reference and update time in one PostgreSQL project row. Keep source and runtime files in persistent storage. Stage and verify the new package before atomically replacing the current reference. When the new build is identical, return the existing market link. Reclaim superseded packages after active jobs finish. Keep the current draft and intentional user outputs. The market design specifies file cleanup, icons and acceptance tests. [Tool market design](tool-market.md)

## 5. How the agent proves a package works

The builder calls a test service with the build ID and fixture set. It receives case names, expected and actual results, error codes and scoped artifact references. Run the release bundle in an isolated test browser using the real loader and SDK. Programmatic tests call operations directly, seed view states and inspect the rendered DOM. The harness can dispatch component events to verify control wiring without desktop access. Platform-owned tests exercise the bridge, file grants, cancellation and release integrity independently of agent-authored tests.

| Case for the comparison tool | Observable result |
| --- | --- |
| Two synthetic lists share a TDoc number with different titles | Calling `compare` returns the expected old and new title. The packaged view renders both. |
| A list repeats a TDoc number | The result identifies the ambiguous number. The view offers a resolution and preserves the selected row during correction if specified in the brief. |
| A fixture is corrupt or a handle expired | The test receives a typed error. The user sees a recoverable state. |
| Preview passes, then the author changes the code | The prior test still belongs to the earlier build. The changed build requires its own result to publish. |
| A second user opens the release while the owner edits | The consumer receives the published digest and can process their own files. Draft sources, fixtures and builder conversation stay author-only. |

The platform should first prove one hand-authored package can build, launch, execute, pass these tests, publish, and update in place under two test accounts. Then give the same kit and APIs to the builder agent. That exercise determines whether an independent author can actually implement the contract.

## Repository integration points

- `frontend/src/pages/LocalTools/Catalog.tsx` contains the current built-in catalog. Add registry-backed listings alongside these routes and a generic package host.
- `frontend/src/utils/localTools/` contains browser document logic suitable for a reference package or curated library after its dependencies and behavior are checked.
- `server/agent-skills/package.ts` already uses hashed package revisions on persistent storage. Its file validation and storage conventions are relevant precedents.
- `server/prisma/schema.prisma` declares PostgreSQL. Add dedicated tool registry models when implementing.
- `docs/agent-config-sync.md` documents config ownership and skill binding. `sandbox/README.md` describes the current broker and runner mount model.

Protocol references: [JSON Schema 2020-12](https://json-schema.org/draft/2020-12) and [HTML message channels](https://html.spec.whatwg.org/multipage/web-messaging.html#message-channels).
