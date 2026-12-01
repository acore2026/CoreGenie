import { record } from "../agent-system/message.ts";
import { errorMessage } from "../utils/errors/message.ts";
import type { AgentToolContext } from "./context.ts";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { imageSize } from "image-size";
import { defineTool } from "./definition.ts";
import { filesystem } from "../services/workspaceFiles/manager.ts";
import { ModelCapability } from "../models/modelCapability.ts";
import { createChatModel, selectedProvider } from "../resources/models.ts";
import { contentText, userContent } from "../agent-system/message.ts";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MIN_IMAGE_DIMENSION = 11;
const SUPPORTED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/bmp",
]);

function visionModel(context: AgentToolContext) {
  const snapshot = context.run.runtimeSnapshot;
  if (!record(snapshot)) return null;
  const selected = record(snapshot.roleModels)
    ? snapshot.roleModels.vision
    : null;
  return (
    (typeof selected === "string" && selected) ||
    (typeof snapshot.selectedModel === "string" && snapshot.selectedModel) ||
    null
  );
}

const inspectImage = defineTool({
  id: "vision.inspect",
  name: "vision_inspect",
  description:
    "Inspect a raster image in the current workspace with the configured vision model. Use it for diagrams, signaling flows, tables, and figures whose relationships cannot be recovered reliably from text alone.",
  action: false,
  effect: "read",
  idempotency: "safe",
  capabilities: ["vision"],
  schema: z.object({
    path: z.string().trim().min(1).max(2_000),
    instructions: z.string().trim().min(1).max(4_000).optional(),
  }),
  activity: ({ path: imagePath }) => `Inspecting visual ${imagePath}`,
  execute: async (
    { path: imagePath, instructions },
    context,
    runnableConfig
  ) => {
    const manager = filesystem.forWorkspace(context.workspace.id);
    const target = await manager.validatePath(imagePath);
    const stats = await fs.stat(target);
    if (!stats.isFile()) throw new Error("Vision input must be a file.");
    if (stats.size > MAX_IMAGE_BYTES)
      throw new Error("Vision input exceeds the 10 MiB limit.");

    const attachment = await manager.readImageAsAttachment(target);
    if (!attachment || !SUPPORTED_IMAGE_TYPES.has(attachment.mime))
      throw new Error(
        "Unsupported image type. Use PNG, JPEG, WEBP, GIF, or BMP."
      );

    let dimensions;
    try {
      dimensions = imageSize(await fs.readFile(target));
    } catch (error) {
      throw new Error(`无法读取图像尺寸：${errorMessage(error)}`);
    }
    const width = Number(dimensions.width) || 0;
    const height = Number(dimensions.height) || 0;
    if (width < MIN_IMAGE_DIMENSION || height < MIN_IMAGE_DIMENSION) {
      const summary = `已跳过 ${path.basename(target)}：图像实际尺寸为 ${width}×${height} 像素，过小，不能可靠分析。`;
      await context.emit("vision.skipped", {
        sourcePath: imagePath,
        reason: "image_too_small",
        width,
        height,
      });
      return {
        ok: true,
        code: "VISION_SKIPPED_TOO_SMALL",
        summary,
        data: {
          path: imagePath,
          mimeType: attachment.mime,
          width,
          height,
          analysis: summary,
        },
        evidenceIds: [],
        artifactIds: [],
        retryable: false,
      };
    }

    await ModelCapability.seedBuiltins();
    const provider = selectedProvider(context.workspace);
    const model = visionModel(context);
    const capability = model
      ? await ModelCapability.get(provider, model)
      : null;
    if (!model || !capability?.vision)
      throw new Error(
        "No explicitly vision-capable model is configured for this Agent."
      );

    const prompt = [
      "Analyze this image as evidence for a 3GPP technical proposal review.",
      "Report only what is visibly supported: visible text, entities, interfaces, arrows/message direction, numbered sequence, and ambiguous or unreadable details.",
      "Never infer a signaling direction when the arrow is not visible.",
      instructions ? `Specific focus: ${instructions}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    const response = await createChatModel({
      workspace: context.workspace,
      model,
      temperature: 0,
      thinking: false,
    }).invoke(
      [
        {
          role: "system",
          content:
            "You are a precise multimodal evidence extractor. Return concise Chinese Markdown and include an explicit uncertainty section.",
        },
        { role: "user", content: userContent(prompt, [attachment]) },
      ],
      {
        ...(runnableConfig?.callbacks
          ? { callbacks: runnableConfig.callbacks }
          : {}),
        tags: ["feature:3gpp-review", "role:vision"],
        metadata: {
          role: "vision",
          model,
          sourcePath: path.relative(manager.getAllowedDirectories()[0], target),
          mimeType: attachment.mime,
          byteSize: stats.size,
          width,
          height,
        },
        runName: "inspect-3gpp-visual",
        signal: context.signal,
      }
    );
    const analysis = contentText(response.content).trim();
    if (!analysis) throw new Error("The vision model returned no analysis.");
    await context.emit("model.routed", {
      role: "vision",
      model,
      capability: "vision",
      sourcePath: imagePath,
    });
    return {
      ok: true,
      code: "VISION_ANALYZED",
      summary: `Inspected ${path.basename(target)} with ${model}.`,
      data: {
        path: imagePath,
        model,
        mimeType: attachment.mime,
        analysis,
      },
      evidenceIds: [],
      artifactIds: [],
      retryable: false,
    };
  },
});

export {
  inspectImage,
  MAX_IMAGE_BYTES,
  MIN_IMAGE_DIMENSION,
  SUPPORTED_IMAGE_TYPES,
};
