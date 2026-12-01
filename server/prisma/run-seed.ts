import { existsSync } from "node:fs";

const compiledSeed = new URL("../dist/prisma/seed.js", import.meta.url);
const sourceSeed = new URL("./seed.ts", import.meta.url);
await import((existsSync(compiledSeed) ? compiledSeed : sourceSeed).href);
