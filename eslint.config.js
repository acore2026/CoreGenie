import tseslint from "typescript-eslint";

export default [
  {
    files: ["packages/contracts/src/**/*.mts", "packages/contracts/src/**/*.ts"],
    languageOptions: {parser: tseslint.parser},
    plugins: {"@typescript-eslint": tseslint.plugin},
    rules: {"@typescript-eslint/no-explicit-any": "error"},
  },
];
