import type { RequestHandler } from "express";

export function httpLogger({ enableTimestamps = false } = {}): RequestHandler {
  return (req, res, next) => {
    res.once("finish", () => {
      const color = res.statusCode >= 400 ? "\x1b[31m" : "\x1b[32m";
      const timestamp = enableTimestamps
        ? " @ " + new Date().toLocaleTimeString("en-US", { hour12: true })
        : "";
      console.log(
        `\x1b[32m[HTTP]\x1b[0m ${color}${res.statusCode}\x1b[0m ${req.method} -> ${req.path}${timestamp}`
      );
    });
    next();
  };
}
