import path from "node:path";
import { configuredStorageDir } from "../../utils/paths.mts";

export class AppError extends Error {
  constructor(
    message: string,
    public status = 400
  ) {
    super(message);
  }
}
export const root = (...parts: string[]) =>
  path.resolve(configuredStorageDir(), "apps", ...parts);
