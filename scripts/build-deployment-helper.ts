import { readFileSync, writeFileSync } from "node:fs";
import ts from "typescript";

// Operators download this single CommonJS file and run it without project dependencies.
const source = new URL("./deploy-existing-container.ts", import.meta.url);
const output = new URL("./deploy-existing-container.cjs", import.meta.url);
const { outputText } = ts.transpileModule(readFileSync(source, "utf8"), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
});
if (process.argv.includes("--check")) {
  if (readFileSync(output, "utf8") !== outputText) {
    throw new Error(
      "Regenerate the deployment helper with pnpm build:deploy-helper."
    );
  }
} else {
  writeFileSync(output, outputText);
}
