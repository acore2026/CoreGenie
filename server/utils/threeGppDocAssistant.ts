import {
  WG_PATHS,
  ALL_WG_KEYS,
  invalid,
  classifyDocId,
} from "./threeGppClassifier.ts";
import { getSourceStatus } from "./threeGppSources.ts";
import { resolveProtocol } from "./protocolFinder.ts";
import {
  type Signal,
  type Lookup,
  MAX_BATCH_ITEMS,
} from "./threeGppDocAssistant/common.ts";
import {
  resolveTdoc,
  resolveWorkshop,
  resolveRfc,
  resolveIetfDraft,
} from "./threeGppDocAssistant/lookup.ts";

export async function lookupDocument({
  q,
  hint = "",
  refresh = "0",
  signal,
  onProgress,
}: Signal & {
  q: string;
  hint?: string;
  refresh?: string | boolean;
  onProgress?: Lookup<"tdoc">["onProgress"];
}) {
  const classification = classifyDocId(q);
  const doRefresh = refresh === "1" || refresh === true;

  if (classification.kind === "spec") {
    if (
      hint &&
      !/^(?:rel-?)?(?:[0-9]|[12][0-9]|30)$/i.test(String(hint).trim())
    )
      throw invalid("Release 请填写数字，例如 18。");
    const specResult = await resolveProtocol({
      q,
      signal,
      rel: String(hint || "").trim() || undefined,
      refresh: doRefresh ? "1" : "0",
    });
    return {
      kind: "spec",
      classification,
      specResult,
    };
  }

  if (classification.kind === "tdoc") {
    return resolveTdoc({
      classification,
      onProgress,
      hint,
      refresh: doRefresh,
      signal,
    });
  }

  if (classification.kind === "workshop") {
    return resolveWorkshop({
      classification,
      refresh: doRefresh,
      signal,
    });
  }

  if (classification.kind === "rfc") {
    return resolveRfc({ classification, signal });
  }

  if (classification.kind === "ietf-draft") {
    return resolveIetfDraft({ classification, signal });
  }

  throw invalid("无法识别的文档类型。", 400);
}

export function getAssistantConfig() {
  return {
    groups: ALL_WG_KEYS,
    wgPaths: WG_PATHS,
    sources: getSourceStatus(),
    maxBatchItems: MAX_BATCH_ITEMS,
  };
}
export {
  listWgMeetings,
  resolveAgendaAndNotes,
} from "./threeGppDocAssistant/meetings.ts";
export {
  convertDocFile,
  getDocConvertStatus,
  extractDocMember,
} from "./threeGppDocAssistant/files.ts";
export {
  parseChangeRequestsHtml,
  searchChangeRequests,
} from "./threeGppDocAssistant/changeRequests.ts";
export {
  listBatchItems,
  parseBatchExcelBuffer,
  buildBatchArchive,
} from "./threeGppDocAssistant/batch.ts";
export { downloadDocument } from "./threeGppSources.ts";
