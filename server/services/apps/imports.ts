import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { archive } from "./contract.ts";
import { address } from "./common.ts";
import { failure, redact, type Step } from "./diagnostics.ts";
import type { Preparation } from "./prepare.ts";
import { checkPython } from "./python.ts";
import { release } from "./releases.ts";
import { AppError, root } from "./storage.ts";

const lifetime = 86400000;
const active = new Map<string, Promise<void>>();
export type ImportJob = {
  id: string;
  owner: number;
  target?: string;
  workspace?: string;
  started: number;
  steps: Step[];
  status: "running" | "failed" | "ready";
  error?: string;
  debug?: boolean;
  preview?: { slug: string; url: string; report: Preparation["report"] };
};
const folder = (id: string) => root("imports", z.string().uuid().parse(id));
export const draftPath = (id: string) => folder(id) + "/draft.zip";
async function save(job: ImportJob) {
  const file = folder(job.id) + "/log.json";
  await fs.writeFile(file + ".tmp", JSON.stringify(job), { mode: 0o600 });
  await fs.rename(file + ".tmp", file);
}

export async function readImport(id: string, owner: number) {
  const job: ImportJob | null = await fs
    .readFile(folder(id) + "/log.json", "utf8")
    .then(JSON.parse, () => null);
  if (!job || job.owner !== owner || Date.now() - job.started >= lifetime)
    throw new AppError("导入记录不存在或已超过 24 小时，请重新导入。", 404);
  if (
    job.status === "running" &&
    !active.has(id) &&
    Date.now() - (job.steps.at(-1)?.at ?? job.started) > 300000
  ) {
    job.status = "failed";
    job.error = "导入已中断，请重新上传项目。";
  }
  return job;
}

export async function startImport(
  owner: number,
  file: Express.Multer.File | undefined,
  input: Pick<Preparation, "ai" | "idea">,
  target?: string,
  workspace?: string
) {
  const id = randomUUID();
  const job: ImportJob = {
    id,
    owner,
    target,
    workspace,
    started: Date.now(),
    status: "running",
    steps: [],
  };
  await fs.mkdir(folder(id), { recursive: true, mode: 0o700 });
  await save(job);
  const task = runImport(job, file, input)
    .catch((error) => {
      console.error(
        "App import storage",
        id,
        (error as NodeJS.ErrnoException)?.code
      );
    })
    .finally(() => active.delete(id));
  active.set(id, task);
  return { id, task };
}

async function runImport(
  job: ImportJob,
  file: Express.Multer.File | undefined,
  input: Pick<Preparation, "ai" | "idea">
) {
  const slug = "preview-" + randomUUID();
  let pending = Promise.resolve();
  const options: Preparation = {
    ...input,
    checkPython,
    preview: true,
    progress(stage, detail, state = "running") {
      const message = redact(detail);
      job.steps.push({ stage, detail: message, state, at: Date.now() });
      if (state === "error" || state === "warning")
        console.warn("App import", job.id, stage, state, message.slice(0, 500));
      pending = pending
        .then(() => save(job))
        .catch(() => console.error("App import log", job.id));
    },
  };
  try {
    await release(
      slug,
      file,
      job.owner,
      { title: "预览", description: "", visibility: "preview" },
      options
    );
    job.preview = { slug, url: address(slug), report: options.report };
    job.debug = true;
    options.progress!("preview", "预览已就绪，尚未发布。", "ok");
    job.status = "ready";
  } catch (error) {
    if (!(error instanceof AppError))
      console.error(
        "App import exception",
        job.id,
        (error as NodeJS.ErrnoException)?.code
      );
    job.error = failure(error);
    const last = job.steps.at(-1);
    if (last?.state !== "error")
      options.progress!(last?.stage || "project", job.error, "error");
    if (options.snapshot?.size && !job.workspace) {
      try {
        await fs.writeFile(draftPath(job.id), archive(options.snapshot), {
          mode: 0o600,
        });
        job.debug = true;
      } catch {
        options.progress!(
          "project",
          "未能保存调试副本，请重新导入。",
          "warning"
        );
      }
    }
    job.status = "failed";
  }
  await pending;
  await save(job);
}

export async function cleanupImports() {
  const names = await fs
    .readdir(root("imports"))
    .catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return [];
      throw e;
    });
  for (const id of names) {
    if (!z.string().uuid().safeParse(id).success || active.has(id)) continue;
    const dir = folder(id);
    const stat = await fs.stat(dir).catch(() => null);
    if (stat && Date.now() - stat.mtimeMs >= lifetime)
      await fs.rm(dir, { recursive: true, force: true });
  }
}
