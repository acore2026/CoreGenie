import { execFileSync } from "node:child_process";
const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" }).split("\0");
// The SHA-pinned installer downloads this distribution directly from the repository.
const legacy = files.filter((file) => /\.(?:js|jsx|cjs|mjs)$/.test(file) && file !== "scripts/deploy-existing-container.cjs");
if (legacy.length) {
  console.error("手写代码请使用 TypeScript：\n" + legacy.join("\n"));
  process.exitCode = 1;
}
