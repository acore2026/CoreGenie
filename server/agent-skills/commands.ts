import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { serverRoot } from "../utils/paths.mts";
const nonempty = z.string().refine((text) => Boolean(text.trim()));
const commandSchema = z.object({
  command: z.string().regex(/^\/[a-z0-9][a-z0-9_-]*$/),
  prompt: nonempty,
  description: nonempty,
});
const COMMAND_SEED_SETTING = "builtin_commands_seed_v1";
const COMMAND_ROOT = path.resolve(serverRoot, "../agent-config/commands");

async function seedBuiltinCommands(prisma: PrismaClient) {
  if (
    (
      await prisma.system_settings.findUnique({
        where: { label: COMMAND_SEED_SETTING },
      })
    )?.value === "complete"
  )
    return;
  const names = (await fs.readdir(COMMAND_ROOT))
    .filter((name) => name.endsWith(".json"))
    .sort();
  if (!names.length) throw new Error("Bundled commands are missing.");
  const definitions: z.infer<typeof commandSchema>[] = [];
  const seen = new Set();
  for (const name of names) {
    const parsed = commandSchema.safeParse(
      JSON.parse(await fs.readFile(path.join(COMMAND_ROOT, name), "utf8"))
    );
    if (!parsed.success || seen.has(parsed.data.command))
      throw new Error("Invalid bundled command: " + name);
    const data = parsed.data;
    seen.add(data.command);
    definitions.push(data);
  }
  await prisma.$transaction(async (client) => {
    for (const { command, prompt, description } of definitions) {
      await client.slash_command_presets.upsert({
        where: { uid_command: { uid: 0, command } },
        create: { uid: 0, userId: null, command, prompt, description },
        // Installation edits always win; this only fills missing presets.
        update: {},
      });
    }
    await client.system_settings.upsert({
      where: { label: COMMAND_SEED_SETTING },
      create: { label: COMMAND_SEED_SETTING, value: "complete" },
      update: { value: "complete" },
    });
  });
}
export { seedBuiltinCommands, COMMAND_SEED_SETTING };
