import { renameSync } from "fs";

import path from "path";

console.log(`Running frontend post build script...`);
renameSync(
  path.resolve(import.meta.dirname, "../dist/index.html"),
  path.resolve(import.meta.dirname, "../dist/_index.html")
);
console.log(
  `index.html renamed to _index.html so SSR of the index page can be assumed.`
);
