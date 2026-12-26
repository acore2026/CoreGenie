import {
  afterAll,
  beforeAll,
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import path from "node:path";
import os from "node:os";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import AdmZip from "adm-zip";
import { sandbox } from "../../services/sandbox/index.ts";
import {
  archive,
  example,
  guide,
  infer,
  readProject,
  specOf,
} from "../../services/apps/contract.ts";
import {
  prepare,
  packagePath,
  type Preparation,
} from "../../services/apps/prepare.ts";
import { root } from "../../services/apps/storage.ts";
import { checkPython, sourceDir } from "../../services/apps/python.ts";

const mock = vi.hoisted(() => vi.fn());
vi.mock("../../resources/models.ts", () => ({
  createChatModel: () => ({ invoke: mock }),
}));
let dir: string;
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "cg-app-test-"));
  vi.stubEnv("STORAGE_DIR", dir);
});
afterEach(() => {
  mock.mockReset();
  vi.restoreAllMocks();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});
const zip = (buffer: Buffer) =>
  ({
    originalname: "sample.zip",
    size: buffer.length,
    buffer,
  }) as Express.Multer.File;
const reply = (bytes: Buffer) => ({
  ok: true as const,
  exitCode: 0,
  stdout: JSON.stringify({
    type: "application/octet-stream",
    disposition: null,
    body: bytes.toString("base64"),
    status: 200,
  }),
});
const job = {
  schemaVersion: 1,
  runtime: "python-job",
  entry: "main:run",
  publicDir: "static",
  tests: [{ method: "POST", path: "/api/run", json: { value: 3 } }],
};
describe("App contract", () => {
  it("shows model fallback and sanitized HTTP failures without leaking credentials", async () => {
    const progress = vi.fn();
    mock.mockRejectedValue(
      Object.assign(new Error("secret upstream error"), { status: 401 })
    );
    vi.spyOn(sandbox, "run").mockResolvedValue({
      ok: true,
      exitCode: 0,
      stderr:
        '  File "/tmp/workspace/main.py", line 47, in run\nValueError: missing field password=private-token',
      stdout: JSON.stringify({
        status: 500,
        type: "text/plain",
        disposition: null,
        body: Buffer.from("private body").toString("base64"),
      }),
    });
    await expect(
      prepare(randomUUID(), zip(await example(true)), { ai: true, progress })
    ).rejects.toThrow("missing field");
    expect(mock).toHaveBeenCalledTimes(1);
    const steps = JSON.stringify(progress.mock.calls);
    for (const term of [
      "401",
      "warning",
      "本地规则",
      "POST /generate",
      "500",
      "main.py 第 47 行",
      "missing field",
    ])
      expect(steps).toContain(term);
    for (const term of [
      "/tmp",
      "private-token",
      "private body",
      "secret upstream",
    ])
      expect(steps).not.toContain(term);
  });

  it("checks the real app runner before model use, differentiates startup failures and caches only success", async () => {
    const spy = vi
      .spyOn(sandbox, "run")
      .mockRejectedValueOnce(new Error("unsupported language"))
      .mockResolvedValueOnce({
        ok: true,
        exitCode: 125,
        stderr: "docker: No such image: private.internal/runner",
      })
      .mockResolvedValueOnce({
        ok: true,
        exitCode: 125,
        stderr: "invalid mount config for type bind: /private",
      })
      .mockResolvedValueOnce({
        ok: true,
        exitCode: 125,
        stderr: "unknown Docker option",
      })
      .mockResolvedValueOnce({
        ok: true,
        exitCode: 2,
        stderr: "can't open file '/opt/coregenie/apps_runner.py'",
      })
      .mockResolvedValueOnce(reply(Buffer.from('"3.12.11"')));
    const progress = vi.fn();
    await expect(
      prepare(randomUUID(), zip(await example(true)), {
        ai: true,
        progress,
        checkPython,
      })
    ).rejects.toThrow("不支持应用运行");
    expect(mock).not.toHaveBeenCalled();
    expect(progress).toHaveBeenCalledWith(
      "sandbox",
      expect.stringContaining("不支持应用运行"),
      "error"
    );
    for (const msg of [
      "缺少 Python 运行镜像",
      "工作区挂载",
      "退出码 125",
      "缺少应用运行程序",
    ])
      await expect(checkPython()).rejects.toThrow(msg);
    await expect(Promise.all([checkPython(), checkPython()])).resolves.toEqual([
      expect.stringContaining("3.12.11"),
      expect.stringContaining("3.12.11"),
    ]);
    await checkPython();
    expect(spy).toHaveBeenCalledTimes(6);
    for (const [request] of spy.mock.calls) {
      expect(request.language).toBe("hosted-app");
      await expect(fs.stat(sourceDir(request.toolId!))).rejects.toMatchObject({
        code: "ENOENT",
      });
    }
  });
  it("derives the prompt and Windows project from the same tested specification", async () => {
    const standard = infer(readProject(zip(await example())));
    const legacy = readProject(zip(await example(true)));
    expect(legacy.has("start.bat")).toBe(true);
    expect(infer(legacy)).toEqual(standard);
    const doc = await guide();
    expect(standard.schemaVersion).toBe(doc.version);
    expect(doc.prompt).toContain(JSON.stringify(standard, null, 2));
    expect(doc.prompt).toContain("python-job");
    expect(() => specOf({ ...standard, schemaVersion: 2 })).toThrow(
      "schemaVersion"
    );
    expect(() => specOf({ ...standard, runtime: "windows" })).toThrow(
      "runtime"
    );
    expect(() => specOf({ ...standard, publicDir: "." })).toThrow("独立目录");
    expect(() => specOf({ ...job, tests: [] })).toThrow("tests");
  });
  it("isolates private source and never executes a bat or a model for standard projects", async () => {
    const build = randomUUID(),
      spy = vi
        .spyOn(sandbox, "run")
        .mockResolvedValue(reply(Buffer.from("not a presentation")));
    const file = zip(await example());
    const opts: Preparation = { ai: true };
    await expect(prepare(build, file, opts)).rejects.toThrow("PPTX");
    expect(mock).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        language: "hosted-app",
        toolId: build,
        timeoutSeconds: 60,
      })
    );
    expect(await fs.readdir(root("releases", build))).toEqual([
      "index.html",
      "style.css",
    ]);
    expect(await fs.readdir(sourceDir(build))).toHaveLength(1);
  });
  it("passes sandbox errors back once, preserves input and exports the corrected copy", async () => {
    const build = randomUUID(),
      opts: Preparation = { preview: true, ai: true, progress: vi.fn() };
    const original = zip(await example(true));
    const saved = Buffer.from(original.buffer);
    const spy = vi.spyOn(sandbox, "run").mockResolvedValueOnce({
      ok: true,
      exitCode: 1,
      stderr: "NameError: missing value",
    });
    const deck = new AdmZip();
    for (const name of ["ppt/presentation.xml", "ppt/slides/slide1.xml"])
      deck.addFile(name, Buffer.from("<x/>"));
    spy.mockResolvedValueOnce(reply(deck.toBuffer()));
    const manifest = infer(readProject(original));
    mock
      .mockResolvedValueOnce({
        content: JSON.stringify({ manifest, files: {} }),
      })
      .mockResolvedValueOnce({
        content: JSON.stringify({
          manifest,
          files: { "main.py": "# corrected" },
        }),
      });
    await prepare(build, original, opts);
    expect(mock).toHaveBeenCalledTimes(2);
    expect(opts.progress).toHaveBeenCalledWith(
      "repair",
      expect.stringContaining("main.py"),
      "ok"
    );
    expect(mock.mock.calls[1][0][1].content).toContain("NameError");
    expect(opts.report).toMatchObject({
      ai: true,
      repaired: true,
      changed: ["main.py"],
    });
    expect(original.buffer.equals(saved)).toBe(true);
    expect(
      readProject(zip(await fs.readFile(packagePath(build))))
        .get("main.py")
        ?.toString()
    ).toBe("# corrected");
  });
  it("rejects undeclared paths and keeps hidden files and credentials out of model inputs", async () => {
    const files = readProject(zip(await example(true)));
    files.set(".env", Buffer.from("sensitive"));
    files.set("venv/lib/key.py", Buffer.from("sensitive"));
    const build = randomUUID();
    mock.mockResolvedValue({
      content: JSON.stringify({
        manifest: job,
        files: { "../other.py": "invalid" },
      }),
    });
    await expect(
      prepare(build, zip(archive(files)), { ai: true })
    ).rejects.toThrow("无法安全替换");
    expect(mock.mock.calls[0][0][1].content).not.toContain("sensitive");
    expect(mock).toHaveBeenCalledTimes(2);
  });
  it("reports missing dependencies instead of publishing an empty static app", async () => {
    const spy = vi.spyOn(sandbox, "run").mockResolvedValue({
      ok: true,
      exitCode: 1,
      stderr: "ValueError: 镜像未提供 pywin32",
    });
    await expect(
      prepare(randomUUID(), zip(await example()), {})
    ).rejects.toThrow("pywin32");
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
