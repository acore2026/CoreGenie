import { EncryptionManager } from "../EncryptionManager/index.ts";
import { errorMessage } from "../errors/message.ts";

type Collector = typeof import("@coregenie/collector");
type Metadata = Parameters<Collector["processDocument"]>[0]["metadata"];
type ExtensionRequest = Pick<
  Parameters<Collector["handleExtension"]>[0],
  "endpoint" | "body"
>;
const loadCollector = () => import("@coregenie/collector");

export class CollectorApi {
  log(text: unknown, ...args: unknown[]) {
    console.log(`\x1b[36m[CollectorApi]\x1b[0m ${text}`, ...args);
  }

  #attachOptions() {
    return {
      ocr: {
        langList: process.env.TARGET_OCR_LANG || "eng",
      },
      runtimeSettings: {
        allowAnyIp: process.env.COLLECTOR_ALLOW_ANY_IP ?? "false",
      },
    };
  }

  async online() {
    try {
      await loadCollector();
      return true;
    } catch {
      return false;
    }
  }

  async acceptedFileTypes() {
    try {
      return (await loadCollector()).ACCEPTED_MIMES;
    } catch (e) {
      this.log(errorMessage(e));
      return null;
    }
  }

  async processDocument(filename = "", metadata: Metadata = {}) {
    if (!filename) return false;
    return (await loadCollector()).processDocument({
      filename,
      metadata,
      options: this.#attachOptions(),
    });
  }

  async processLink(
    link = "",
    scraperHeaders: Record<string, string> = {},
    metadata: Metadata = {}
  ) {
    if (!link) return false;
    return (await loadCollector()).processLink({
      link,
      scraperHeaders,
      options: this.#attachOptions(),
      metadata,
    });
  }

  async processRawText(textContent = "", metadata: Metadata = {}) {
    return (await loadCollector()).processRawText({
      textContent,
      metadata,
      options: this.#attachOptions(),
    });
  }

  async forwardExtensionRequest({ endpoint, body }: ExtensionRequest) {
    return (await loadCollector()).handleExtension({
      endpoint,
      body,
      encryptionKeyBase64: new EncryptionManager().xPayload,
    });
  }

  async getLinkContent(link = "", captureAs = "text") {
    if (!link) return false;
    return (await loadCollector()).getLinkContent({
      link,
      captureAs,
      options: this.#attachOptions(),
    });
  }

  async parseDocument(
    filename = "",
    parseOptions: { absolutePath?: string | null } = {}
  ) {
    if (!filename) return false;
    return (await loadCollector()).parseDocument({
      filename,
      options: {
        ...this.#attachOptions(),
        absolutePath: parseOptions.absolutePath || null,
      },
    });
  }
}
