import fs from "fs/promises";
import type { Stats } from "node:fs";
import path from "node:path";
import mime from "mime";
import { marked } from "marked";
import { describesFile, resultFile } from "./resultFile.ts";
import { AgentRunArtifact } from "../models/agentRunArtifact.ts";
import { workspaceFileRelativePath } from "./attachments.ts";

import { record } from "./message.ts";
import { errorMessage } from "../utils/errors/message.ts";
import type { filesystem } from "../services/workspaceFiles/manager.ts";
import type { AgentToolContext, ToolResult } from "../tools/context.ts";
type Artifact = NonNullable<
  Awaited<ReturnType<typeof AgentRunArtifact.forRun>>[number]
>;
type Manager = Pick<ReturnType<typeof filesystem.forWorkspace>, "validatePath">;
type Reference = {
  storagePath: string;
  description: string;
  fromReply?: boolean;
  taskId?: string | null;
};
type RunOutputs = { runId: string; workspaceManager: Manager };
type TaskOutputs = RunOutputs & {
  tasks?: {
    id: string;
    writeIntent?: boolean;
    resultSummary?: string | null;
  }[];
  finalResponse?: string;
};
const MAX_REFERENCED_ARTIFACTS = 500;
const MAX_INLINE_REPORT_BYTES = 64 * 1024;
const INLINE_REPORT_EXTENSIONS = new Set([".md", ".txt", ".csv"]);

function outputRelativePath(value: unknown) {
  const relative = workspaceFileRelativePath(value)?.replace(/\/+$/, "");
  // Internal runtime files are not deliverables. Never offer the workspace root.
  if (
    !relative ||
    relative
      .split("/")
      .some(
        (part) =>
          part.startsWith(".") ||
          part.endsWith(".assets") ||
          ["_meta", "_tmp", "tmp"].includes(part)
      )
  )
    return null;
  return relative;
}

async function registerWorkspaceOutputs({
  runId,
  references,
  workspaceManager,
}: RunOutputs & { references: Reference[] }) {
  if (!references.length) return [];
  const existing = await AgentRunArtifact.forRun(runId);
  const byPath = new Map(
    existing
      .filter((item) => item !== null)
      .map((item) => [outputRelativePath(item.storagePath), item])
  );
  const registered = new Map<string, Artifact>();
  for (const reference of references) {
    const relative = outputRelativePath(reference.storagePath);
    if (!relative || registered.has(relative)) continue;
    try {
      const absolute = await workspaceManager.validatePath(relative);
      const stats = await fs.stat(absolute);
      const directory = stats.isDirectory?.() === true;
      if (!stats.isFile() && !directory) continue;
      const previous = byPath.get(relative);
      const filename = `${path.posix.basename(relative)}${directory ? ".zip" : ""}`;
      const metadata = record(previous?.metadata) ? previous.metadata : {};
      const needsUpdate =
        !previous ||
        (metadata.description !== reference.description &&
          reference.description !== LEGACY_DESCRIPTION &&
          !(
            reference.fromReply &&
            typeof metadata.description === "string" &&
            metadata.description.trim() &&
            metadata.description !== LEGACY_DESCRIPTION
          ));
      const artifact = needsUpdate
        ? await AgentRunArtifact.registerWorkspaceOutput({
            id: previous?.id,
            runId,
            taskId: reference.taskId,
            kind: directory ? "workspaceDirectory" : "workspaceFile",
            description: reference.description,
            mimeType: directory
              ? "application/zip"
              : mime.getType(relative) || "application/octet-stream",
            storagePath: relative,
            byteSize: directory ? 0 : stats.size,
            metadata: { role: "agent-reported-output", filename, ...metadata },
          })
        : previous;
      if (artifact) registered.set(relative, artifact);
    } catch (error) {
      if (!record(error) || !["ENOENT", "ENOTDIR"].includes(String(error.code)))
        console.warn(
          "[Agent artifacts] Unable to register output:",
          errorMessage(error)
        );
    }
  }
  return [...registered.values()];
}

function legacyToolPaths(
  toolId: string,
  args: unknown,
  result: unknown
): string[] {
  if (!record(result)) return [];
  if (toolId === "filesystem.write" && result.ok)
    return record(args) && typeof args.path === "string" ? [args.path] : [];
  if (toolId === "3gpp.download")
    return record(result.data) && Array.isArray(result.data.outputs)
      ? result.data.outputs.flatMap((output: unknown) =>
          record(output) && typeof output.directory === "string"
            ? [output.directory]
            : []
        )
      : referencedWorkspacePaths(result.data);
  if (["bash", "python", "3gpp.convert-markdown"].includes(toolId))
    return referencedWorkspacePaths(result.data);
  return [];
}

const LEGACY_DESCRIPTION = "历史附件（未填写说明）";

function describedResult(value: unknown): Reference[] {
  const parsed = resultFile.safeParse(value);
  return parsed.success
    ? [{ storagePath: parsed.data.path, description: parsed.data.description }]
    : [];
}

function toolOutputReferences(
  toolId: string,
  args: unknown,
  result: unknown
): Reference[] {
  if (!record(result)) return [];
  if (toolId === "filesystem.write")
    return result.ok ? describedResult(args) : [];
  if (toolId === "bash" || toolId === "python")
    return result.ok && record(args) && Array.isArray(args.resultFiles)
      ? args.resultFiles.flatMap(describedResult)
      : [];
  if (!record(result.data)) return [];
  const data = result.data;
  if (toolId === "3gpp.download" && Array.isArray(data.outputs)) {
    return data.outputs.flatMap((output: unknown) => {
      if (!record(output) || typeof output.directory !== "string") return [];
      const scope = [data.meeting, output.ki || output.agendaItem]
        .filter(Boolean)
        .join(" ");
      const count =
        typeof output.fileCount === "number"
          ? `（${output.fileCount} 份）`
          : "";
      return [
        {
          storagePath: output.directory,
          description: `${scope} 提案下载目录${count}`.trim(),
        },
      ];
    });
  }
  // The conversion tool registers its ZIP with the source document and download name.
  if (
    toolId === "3gpp.convert-markdown" &&
    result.ok &&
    typeof data.markdownPath === "string"
  )
    return [
      {
        storagePath: data.markdownPath,
        description: `${data.tdoc || path.posix.parse(data.markdownPath).name} 的 Markdown 正文`,
      },
    ];
  return [];
}

function replyReferences(text: string): Reference[] {
  const refs: Reference[] = [];
  marked.walkTokens(marked.lexer(text), (token) => {
    if (
      token.type !== "link" ||
      !token.href.startsWith("/workspace/") ||
      refs.length >= MAX_REFERENCED_ARTIFACTS
    )
      return;
    let file = token.href;
    try {
      file = decodeURIComponent(file);
    } catch {
      return;
    }
    refs.push(...describedResult({ path: file, description: token.text }));
  });
  return refs;
}

async function registerRunArtifacts({
  runId,
  tasks = [],
  finalResponse = "",
  workspaceManager,
  restoreLegacy = false,
}: TaskOutputs & { restoreLegacy?: boolean }) {
  const references = new Map<string, Reference>();
  function add(ref: Reference) {
    const key = outputRelativePath(ref.storagePath);
    if (key && (ref.description !== LEGACY_DESCRIPTION || !references.has(key)))
      references.set(key, ref);
  }
  function fromReply(text: string, taskId?: string) {
    if (restoreLegacy) {
      for (const storagePath of referencedWorkspacePaths(text))
        add({ storagePath, description: LEGACY_DESCRIPTION, taskId });
    }
    for (const ref of replyReferences(text))
      add({ ...ref, taskId, fromReply: true });
  }
  for (const task of tasks) {
    if (task.writeIntent) fromReply(task.resultSummary || "", task.id);
  }
  fromReply(finalResponse);

  // Declarations from the producing tool take precedence over link text.
  const executions = await AgentRunArtifact.outputExecutionsForRun(runId);
  for (const execution of executions) {
    try {
      const args = JSON.parse(execution.arguments || "{}");
      const result = JSON.parse(execution.result || "{}");
      if (restoreLegacy) {
        for (const storagePath of legacyToolPaths(
          execution.tool_id,
          args,
          result
        )) {
          add({
            storagePath,
            description: LEGACY_DESCRIPTION,
            taskId: execution.task_id,
          });
        }
      }
      for (const ref of toolOutputReferences(execution.tool_id, args, result))
        add({ ...ref, taskId: execution.task_id });
    } catch {
      /* Old tool records can be unstructured. */
    }
  }
  return registerWorkspaceOutputs({
    runId,
    references: [...references.values()],
    workspaceManager,
  });
}

async function registerToolArtifacts({
  descriptor,
  args,
  result,
  context,
}: {
  descriptor: { id: string };
  args: unknown;
  result: ToolResult;
  context: AgentToolContext;
}) {
  const references = toolOutputReferences(descriptor.id, args, result);
  if (
    !context.workspace?.id ||
    (!references.length && !result.artifactIds?.length)
  )
    return [];
  const workspaceManager = (
    await import("../services/workspaceFiles/manager.ts")
  ).filesystem.forWorkspace(context.workspace.id);
  await workspaceManager.ensureInitialized();
  const registered = await registerWorkspaceOutputs({
    runId: context.run.id,
    workspaceManager,
    references: references.map((ref) => ({ ...ref, taskId: context.taskId })),
  });
  result.artifactIds = [
    ...new Set([
      ...(result.artifactIds || []),
      ...registered.map((item) => item.id),
    ]),
  ];
  const outputs = await collectRunOutputs({
    runId: context.run.id,
    workspace: context.workspace,
    workspaceManager,
  });
  if (outputs.length) await context.emit("artifacts.updated", { outputs });
  return registered;
}

function artifactOutput(
  artifact: Artifact & { storagePath: string },
  workspace: { slug: string },
  stats: Pick<Stats, "size">
) {
  const archive = artifact.kind === "workspaceDirectory";
  const metadata = record(artifact.metadata) ? artifact.metadata : {};
  const filename =
    (typeof metadata.filename === "string" && metadata.filename) ||
    `${path.posix.basename(artifact.storagePath)}${archive ? ".zip" : ""}`;
  const description =
    (typeof metadata.description === "string" && metadata.description.trim()) ||
    (artifact.title && describesFile(artifact.title, filename)
      ? artifact.title
      : LEGACY_DESCRIPTION);
  return {
    type: "workspaceFile",
    payload: {
      workspaceSlug: workspace.slug,
      description,
      path: artifact.storagePath,
      filename,
      ...(archive ? { archive: true } : { fileSize: stats.size }),
      artifactId: artifact.id,
    },
  };
}

async function collectRunOutputs({
  runId,
  workspace,
  workspaceManager,
  artifacts,
}: RunOutputs & {
  workspace: { slug: string };
  artifacts?: (Artifact | null)[];
}) {
  const outputs = [];
  const paths = new Set<string>();
  for (const artifact of artifacts || (await AgentRunArtifact.forRun(runId))) {
    if (
      !artifact ||
      !["workspaceFile", "workspaceDirectory"].includes(artifact.kind)
    )
      continue;
    const relative = outputRelativePath(artifact.storagePath);
    if (!relative || paths.has(relative)) continue;
    try {
      const stats = await fs.stat(
        await workspaceManager.validatePath(relative)
      );
      if (
        artifact.kind === "workspaceDirectory"
          ? !stats.isDirectory()
          : !stats.isFile()
      )
        continue;
      outputs.push(
        artifactOutput({ ...artifact, storagePath: relative }, workspace, stats)
      );
      paths.add(relative);
    } catch {
      /* Removed files are not downloadable. */
    }
  }
  return outputs.sort(
    (left, right) => outputPriority(left) - outputPriority(right)
  );
}

function outputPriority(output: ReturnType<typeof artifactOutput>) {
  const value = output.payload.path;
  const archive = "archive" in output.payload && output.payload.archive;
  if (!archive && /(?:^|\/)(?:deliverables|reports|analysis)\//i.test(value))
    return 0;
  if (
    !archive &&
    /(?:report|报告|summary|总结|comparison|inventory|per-doc|对比|清单)/i.test(
      path.posix.basename(value)
    )
  )
    return 1;
  return archive ? 2 : 3;
}

function requestNeedsInlineDataset(value: unknown) {
  return /(?:列出|列明|逐项|每(?:个|篇|条)|完整清单|list(?:\s+all)?|each|every|rows?|fields?)/i.test(
    String(value || "")
  );
}

function tabularRowCount(value: unknown) {
  const lines = String(value || "").split(/\r?\n/);
  const markdownRows = lines.filter(
    (line) =>
      /^\s*\|.*\|\s*$/.test(line) &&
      !/^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(line)
  ).length;
  const csvRows = lines.filter((line) => /,/.test(line)).length;
  return Math.max(markdownRows, csvRows);
}

function referencedWorkspacePaths(value: unknown) {
  const paths = new Set<string>();
  const collect = (input: unknown): void => {
    if (typeof input === "string") {
      const remaining = input.replace(
        /[`"'](\/workspace\/[^`"'\r\n]+)[`"']/g,
        (_match, workspacePath) => {
          paths.add(workspacePath);
          return " ";
        }
      );
      const plain = remaining.matchAll(/\/workspace\/[^\s`"'<>|]+/g);
      for (const match of plain) paths.add(match[0]);
      return;
    }
    if (Array.isArray(input)) return input.forEach(collect);
    if (input && typeof input === "object")
      Object.values(input).forEach(collect);
  };
  collect(value);
  return [...paths]
    .map((candidate) => candidate.replace(/[)\]}>，。；、,:;]+$/g, "").trim())
    .filter(
      (candidate) =>
        !["?", "*", "[", "]"].some((token) => candidate.includes(token))
    )
    .slice(0, MAX_REFERENCED_ARTIFACTS);
}

async function completeInlineDatasetResponse({
  request,
  responseText,
  artifacts = [],
  workspaceManager,
}: {
  request: unknown;
  responseText: string;
  artifacts?: Pick<Artifact, "storagePath">[];
  workspaceManager: Manager;
}) {
  if (!requestNeedsInlineDataset(request))
    return { text: responseText, addition: "" };
  const currentRows = tabularRowCount(responseText);
  let best = null;
  for (const artifact of artifacts) {
    const relative = workspaceFileRelativePath(artifact.storagePath);
    if (!relative || !INLINE_REPORT_EXTENSIONS.has(path.extname(relative)))
      continue;
    try {
      const absolute = await workspaceManager.validatePath(relative);
      const stats = await fs.stat(absolute);
      if (!stats.isFile() || stats.size > MAX_INLINE_REPORT_BYTES) continue;
      const content = await fs.readFile(absolute, "utf8");
      const rows = tabularRowCount(content);
      if (rows <= currentRows + 2 || (best && rows <= best.rows)) continue;
      best = { content, rows };
    } catch {
      // Ignore an unavailable or non-text report candidate.
    }
  }
  if (!best) return { text: responseText, addition: "" };
  const addition = `\n\n---\n\n以下是工作区报告中的完整清单：\n\n${best.content.trim()}`;
  return { text: `${responseText.trimEnd()}${addition}`, addition };
}

export {
  artifactOutput,
  collectRunOutputs,
  outputRelativePath,
  registerToolArtifacts,
  registerRunArtifacts,
  registerWorkspaceOutputs,
  toolOutputReferences,
  completeInlineDatasetResponse,
  MAX_REFERENCED_ARTIFACTS,
  referencedWorkspacePaths,
  requestNeedsInlineDataset,
  replyReferences,
  tabularRowCount,
};
