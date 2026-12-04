import path from "node:path";
import { z } from "zod";

export const resultDescription = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .describe(
    "Say what this particular file contains or is for. This is the user-visible card heading."
  );

export function describesFile(description: string, file: string) {
  const label = description.trim().toLowerCase();
  const name = path.posix.basename(file.replaceAll("\\", "/")).toLowerCase();
  return (
    !!label &&
    ![name, path.posix.parse(name).name, file.trim().toLowerCase()].includes(
      label
    ) &&
    !/^(?:下载|打开|查看|附件|文件|结果文件|download|open|file|attachment)$/i.test(
      label
    )
  );
}

export const resultFile = z
  .object({
    path: z.string().trim().min(1),
    description: resultDescription,
  })
  .refine((item) => describesFile(item.description, item.path), {
    path: ["description"],
    message: "Describe the file's contents or purpose.",
  });
