import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { complete, openModelSocket } from "../../services/apps/llm.ts";
import {
  archive,
  readProject,
  modelExample,
} from "../../services/apps/contract.ts";
import {
  prepare,
  packagePath,
  type Preparation,
} from "../../services/apps/prepare.ts";
import { sandbox } from "../../services/sandbox/index.ts";

const { invoke, create } = vi.hoisted(() => ({
  invoke: vi.fn(),
  create: vi.fn(),
}));
vi.mock("../../resources/models.ts", () => ({ createChatModel: create }));
const messages = [{ role: "user", content: "hello" }];
const zip = (buffer: Buffer) =>
  ({
    buffer,
    size: buffer.length,
    originalname: "project.zip",
  }) as Express.Multer.File;
let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "cg-llm-"));
  vi.stubEnv("STORAGE_DIR", dir);
  vi.stubEnv("APPS_LLM_MODEL", "platform-model");
  vi.stubEnv("GENERIC_OPEN_AI_API_KEY", "private-platform-value");
  create.mockReturnValue({ invoke });
  invoke.mockResolvedValue({ content: "answer" });
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  await fs.rm(dir, { force: true, recursive: true });
});
describe("Hosted application models", () => {
  it("forces the platform provider and model and only accepts text", async () => {
    const id = randomUUID();
    const result = await complete(id, {
      messages,
      model: "local",
      baseURL: "http://localhost",
      apiKey: "own",
      max_tokens: 90000,
    });
    expect(result.model).toBe("platform-model");
    expect(create).toHaveBeenCalledWith({
      model: "platform-model",
      thinking: false,
      temperature: undefined,
      maxTokens: 8192,
      maxRetries: 0,
    });
    expect(result.choices[0].message.content).toBe("answer");
    await expect(
      complete(id, { messages, stream: true })
    ).rejects.toMatchObject({ status: 400 });
    invoke.mockRejectedValueOnce(Error("private-platform-value"));
    await expect(complete(id, { messages })).rejects.toMatchObject({
      status: 502,
      message: expect.not.stringContaining("private-platform-value"),
    });
  });
  it("isolates simultaneous model sessions and removes their sockets", async () => {
    const id = randomUUID();
    const first = await openModelSocket(id, dir);
    const second = await openModelSocket(id, dir);
    const send = (token: string) =>
      new Promise<number | undefined>((resolve, reject) => {
        const text = JSON.stringify({ messages });
        const req = http.request(
          {
            socketPath: path.join(dir, first.settings.name),
            path: "/v1/chat/completions",
            method: "POST",
            headers: {
              Authorization: "Bearer " + token,
              "Content-Length": Buffer.byteLength(text),
            },
          },
          (res) => {
            res.resume();
            resolve(res.statusCode);
          }
        );
        req.on("error", reject);
        req.end(text);
      });
    try {
      expect(await send(second.settings.token)).toBe(401);
      expect(await send(first.settings.token)).toBe(200);
      expect(invoke).toHaveBeenCalledTimes(1);
    } finally {
      await first.close();
      await second.close();
    }
    expect(await fs.readdir(dir)).toEqual([]);
  });
  it("detects environment usage, omits local .env and never exports platform or temporary credentials", async () => {
    const id = randomUUID(),
      opts: Preparation = { preview: true };
    const files = readProject(zip(await modelExample()));
    const spec = JSON.parse(files.get("coregenie.json")!.toString());
    delete spec.llm;
    files.set("coregenie.json", Buffer.from(JSON.stringify(spec)));
    files.set(".env", Buffer.from("LLM_API_KEY=local-only"));
    const run = vi
      .spyOn(sandbox, "run")
      .mockResolvedValue({
        ok: true,
        exitCode: 0,
        stdout: JSON.stringify({
          status: 200,
          body: "",
          type: null,
          disposition: null,
        }),
      });
    await prepare(id, zip(archive(files)), opts);
    expect(opts.report?.spec.llm).toBe(true);
    const code = run.mock.calls[0][0].code;
    expect(code).not.toContain("private-platform-value");
    const { llm } = JSON.parse(code);
    expect(llm.model).toBe("platform-model");
    const exported = readProject(zip(await fs.readFile(packagePath(id))));
    expect(exported.has(".env")).toBe(false);
    const contents = Buffer.concat([...exported.values()]).toString();
    for (const key of [llm.token, "private-platform-value", "local-only"])
      expect(contents).not.toContain(key);
  });
  it("blocks inline key literals before AI adaptation", async () => {
    const files = new Map([
      ["main.py", Buffer.from('LLM_API_KEY="my-private-key"')],
    ]);
    await expect(
      prepare(randomUUID(), zip(archive(files)), { ai: true })
    ).rejects.toThrow("个人模型密钥");
    expect(create).not.toHaveBeenCalled();
  });
});
