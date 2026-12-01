import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { API_BASE } from "@/utils/constants";
import {
  controlClass,
  primaryButtonClass,
  formatBytes,
  isWorkingStatus,
  startDocConvert,
  pollDocConvert,
  fetchDocumentBlob,
  triggerBlobDownload,
  tr,
  type ConvertProgress,
  type DocZipMember,
  type TdocLookupResult,
  type RfcLookupResult,
  type DraftLookupResult,
  type AgendaFileItem,
} from "./api";

function formatElapsed(
  ms: number,
  t: (key: string, params?: Record<string, unknown>) => string
) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return t("local_tools.protocol.duration_sec", { sec });
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0
    ? t("local_tools.protocol.duration_min_sec", { min, rem })
    : t("local_tools.protocol.duration_min", { min });
}

function ConvertProgressPanel({
  status,
  progress,
  localElapsedMs,
  wordBytes = 0,
}: {
  status: string;
  progress?: ConvertProgress;
  localElapsedMs: number;
  wordBytes?: number;
}) {
  const { t } = useTranslation();
  const stage = progress?.stage || status;
  const elapsedMs = Math.max(progress?.elapsedMs || 0, localElapsedMs);
  const effectiveBytes = progress?.wordBytes || wordBytes;

  let label = t("local_tools.protocol.progress_converting");
  let determinatePercent: number | null = null;

  if (stage === "queued") {
    label =
      progress?.queuePosition && progress.queuePosition > 1
        ? t("local_tools.protocol.progress_queued_pos", {
            count: progress.queuePosition - 1,
          })
        : t("local_tools.protocol.progress_queued");
  } else if (stage === "downloading") {
    const loaded = progress?.downloadedBytes || 0;
    const total = progress?.downloadTotalBytes || 0;
    if (total > 0) {
      const pct = Math.min(100, Math.round((loaded / total) * 100));
      determinatePercent = pct;
      label = t("local_tools.protocol.progress_downloading", {
        loaded: formatBytes(loaded) || "0 KB",
        total: formatBytes(total),
        percent: pct,
      });
    } else {
      label = t("local_tools.protocol.progress_downloading_simple");
    }
  } else if (stage === "writing_pdf" && progress?.pdfBytes) {
    label = t("local_tools.protocol.progress_writing_pdf", {
      size: formatBytes(progress.pdfBytes),
    });
  } else if (stage === "finalizing") {
    label = t("local_tools.protocol.progress_finalizing");
    determinatePercent = 98;
  }

  const elapsedText =
    elapsedMs >= 1000
      ? t("local_tools.protocol.progress_elapsed", {
          time: formatElapsed(elapsedMs, t),
        })
      : "";
  const showSlowHint =
    (stage === "converting" || stage === "writing_pdf") &&
    (effectiveBytes >= 8 * 1024 * 1024 || elapsedMs >= 10_000);

  return (
    <div
      className="w-full space-y-1.5 rounded-md border border-theme-sidebar-border bg-theme-bg-secondary/30 px-3 py-2 text-xs text-theme-text-secondary"
      role="status"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>{label}</span>
        {elapsedText && <span className="font-mono">{elapsedText}</span>}
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-theme-sidebar-border/60">
        {determinatePercent !== null ? (
          <div
            className="h-full rounded-full bg-primary-button transition-all duration-300"
            style={{ width: `${Math.max(4, determinatePercent)}%` }}
          />
        ) : (
          <div className="h-full w-2/5 animate-pulse rounded-full bg-primary-button/80" />
        )}
      </div>
      {showSlowHint && (
        <p className="text-[11px] leading-relaxed">{tr("convertSlowHint")}</p>
      )}
    </div>
  );
}

export function FileActions({
  url,
  name,
  member,
  convertible,
  pdfPath,
  status = "idle",
  initialProgress,
  wordBytes = 0,
  mirrored = false,
}: {
  url: string;
  name: string;
  member?: string;
  convertible?: boolean;
  pdfPath?: string;
  status?: string;
  initialProgress?: ConvertProgress;
  wordBytes?: number;
  mirrored?: boolean;
}) {
  const [request, setRequest] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState("");
  const [ready, setReady] = useState(pdfPath);
  const [job, setJob] = useState(status);
  const [progress, setProgress] = useState<ConvertProgress | undefined>(
    initialProgress
  );
  const [localElapsedMs, setLocalElapsedMs] = useState(0);
  const startedAt = useRef<number | null>(null);
  const active = useRef<AbortController | null>(null);
  const payload = member ? { zipUrl: url, member } : { directUrl: url };
  const converting = isWorkingStatus(job) || request === "convert";

  useEffect(() => () => active.current?.abort(), []);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview]
  );
  useEffect(() => {
    if (!converting) {
      startedAt.current = null;
      setLocalElapsedMs(0);
      return;
    }
    if (!startedAt.current) startedAt.current = Date.now();
    const tick = setInterval(() => {
      if (startedAt.current) {
        setLocalElapsedMs(Date.now() - startedAt.current);
      }
    }, 1000);
    return () => clearInterval(tick);
  }, [converting]);

  useEffect(() => {
    if (!isWorkingStatus(job)) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const data = await pollDocConvert(
          member ? { zipUrl: url, member } : { directUrl: url },
          controller.signal
        );
        if (controller.signal.aborted) return;
        setReady(data.pdfPath);
        setError(data.error || "");
        setProgress(data.progress);
        setJob(data.status);
        if (isWorkingStatus(data.status)) timer = setTimeout(poll, 1200);
      } catch (e) {
        if (!controller.signal.aborted) {
          setError(e instanceof Error ? e.message : tr("failed"));
          setJob("failed");
        }
      }
    }
    timer = setTimeout(poll, 1000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [url, member, job]);

  async function run(action: "download" | "pdf" | "convert") {
    const controller = new AbortController();
    active.current = controller;
    setRequest(action);
    setError("");
    try {
      if (action === "convert") {
        startedAt.current = Date.now();
        setLocalElapsedMs(0);
        const data = await startDocConvert(payload, controller.signal);
        setReady(data.pdfPath);
        setProgress(data.progress);
        setJob(data.status);
        setError(data.error || "");
      } else {
        const blob = await fetchDocumentBlob(url, member, controller.signal);
        if (action === "pdf")
          setPreview(
            URL.createObjectURL(new Blob([blob], { type: "application/pdf" }))
          );
        else triggerBlobDownload(blob, name.split("/").pop() || name);
      }
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : tr("failed"));
    } finally {
      if (!controller.signal.aborted) setRequest("");
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {member || mirrored ? (
        <button
          type="button"
          className={controlClass}
          disabled={!!request}
          onClick={() => run("download")}
        >
          {tr(request === "download" ? "extracting" : "download")}
        </button>
      ) : (
        <a className={controlClass} target="_blank" rel="noreferrer" href={url}>
          {tr(/\.zip$/i.test(name) ? "original" : "openFile")} ↗
        </a>
      )}
      {ready ? (
        <a
          className={primaryButtonClass}
          target="_blank"
          rel="noreferrer"
          href={API_BASE + ready}
        >
          {tr("preview")} ↗
        </a>
      ) : convertible ? (
        <button
          type="button"
          className={controlClass}
          disabled={!!request || isWorkingStatus(job)}
          onClick={() => run("convert")}
        >
          {tr(converting ? "working" : job === "failed" ? "retry" : "makePdf")}
        </button>
      ) : (
        /\.pdf$/i.test(name) &&
        (member || mirrored) && (
          <button
            type="button"
            className={controlClass}
            disabled={!!request}
            onClick={() => run("pdf")}
          >
            {tr(request === "pdf" ? "pending" : "preview")}
          </button>
        )
      )}
      {converting && !ready && (
        <ConvertProgressPanel
          status={job === "idle" ? "downloading" : job}
          progress={progress}
          localElapsedMs={localElapsedMs}
          wordBytes={wordBytes}
        />
      )}
      {error && (
        <p role="alert" className="w-full text-sm text-red-400">
          {error}
        </p>
      )}
      {preview && (
        <div className="w-full space-y-2">
          <button className={controlClass} onClick={() => setPreview("")}>
            {tr("previewClose")}
          </button>
          <iframe className="h-[65vh] w-full" title={name} src={preview} />
        </div>
      )}
    </div>
  );
}

export function AgendaFile({
  file,
  meetingFolder = "",
  onViewTdoc,
}: {
  file: AgendaFileItem;
  meetingFolder?: string;
  onViewTdoc?: (id: string, meeting: string) => void;
}) {
  const heading = file.title
    ? file.tdoc
      ? `${file.tdoc} · ${file.title}`
      : file.title
    : file.name;
  return (
    <li className="space-y-2 py-2.5">
      <div>
        <p className="break-words font-medium">{heading}</p>
        {file.title && (
          <p className="mt-0.5 break-all text-xs text-theme-text-secondary">
            {[file.name, file.date, file.size].filter(Boolean).join(" · ")}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {file.tdoc && onViewTdoc && (
          <button
            type="button"
            className={controlClass}
            onClick={() => onViewTdoc(file.tdoc!, meetingFolder)}
          >
            {tr("view")}
          </button>
        )}
        <FileActions
          name={file.name}
          url={file.url}
          mirrored={file.mirrored}
          convertible={file.convertible}
          status={file.status}
          pdfPath={file.pdfPath}
          initialProgress={file.progress}
        />
      </div>
    </li>
  );
}

function Member({ member, url }: { member: DocZipMember; url: string }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-3">
      <span className="break-all">
        {member.name} <small>{formatBytes(member.size)}</small>
      </span>
      <FileActions
        name={member.name}
        url={url}
        member={member.name}
        convertible={member.convertible}
        status={member.status}
        pdfPath={member.pdfPath}
        initialProgress={member.progress}
        wordBytes={member.size}
      />
      {member.reason && (
        <p className="w-full text-xs text-theme-text-secondary">
          {member.reason}
        </p>
      )}
    </li>
  );
}

export function TdocResultView({ result }: { result: TdocLookupResult }) {
  return (
    <section className="space-y-3 rounded-lg border border-theme-sidebar-border p-4">
      <h2 className="text-lg font-semibold">{result.id}</h2>
      <p className="break-all text-sm text-theme-text-secondary">
        {[result.sourceLabel, result.meetingFolder, result.subfolder]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {result.warning && (
        <p role="status" className="text-sm text-theme-text-secondary">
          {result.warning}
        </p>
      )}
      {result.members.length > 0 && (
        <div>
          <h3 className="text-sm font-medium">
            {tr("members", { count: result.members.length })}
          </h3>
          <ul className="divide-y divide-theme-sidebar-border">
            {result.members.map((m) => (
              <Member key={m.name} member={m} url={result.zipUrl} />
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <FileActions
          name={result.zipName}
          url={result.zipUrl}
          mirrored={result.sourceId !== "public"}
          convertible={/\.(?:docx?|rtf)$/i.test(result.zipName)}
        />
        {result.dirUrl && (
          <a
            className={controlClass}
            href={result.dirUrl}
            target="_blank"
            rel="noreferrer"
          >
            {tr("directory")} ↗
          </a>
        )}
      </div>
    </section>
  );
}

export function ExternalDocResultView({
  result,
}: {
  result: RfcLookupResult | DraftLookupResult;
}) {
  return (
    <section className="space-y-3 rounded-lg border border-theme-sidebar-border p-4">
      <h2 className="break-all text-lg font-semibold">{result.id}</h2>
      <div className="flex flex-wrap gap-2">
        {(result.kind === "rfc"
          ? [
              [result.htmlUrl, "openHtml"],
              [result.txtUrl, "openText"],
              [result.pdfUrl, "preview"],
            ]
          : [
              [result.txtUrl, "openDraft"],
              [result.datatrackerUrl, "versions"],
            ]
        ).map(([url, key]) => (
          <a
            className={controlClass}
            href={url}
            target="_blank"
            rel="noreferrer"
            key={url}
          >
            {tr(key)} ↗
          </a>
        ))}
        {result.kind === "rfc" && result.localUrl && (
          <FileActions
            mirrored
            url={result.localUrl}
            name={result.id + ".txt"}
          />
        )}
      </div>
    </section>
  );
}
