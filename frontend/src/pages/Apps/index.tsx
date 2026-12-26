import ImportProject, { DevelopmentGuide } from "./ImportProject";
import { useEffect, useState, useRef, type ReactNode } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { isMobile } from "react-device-detect";
import {
  ArrowSquareOut,
  Plus,
  SlidersHorizontal,
  ShareNetwork,
  CloudArrowUp,
  Sparkle,
  X,
  MagnifyingGlass,
  Code,
  Copy,
  Trash,
} from "@phosphor-icons/react";
import { QRCodeSVG } from "qrcode.react";
import Sidebar, { SidebarMobileHeader } from "@/components/Sidebar";
import { copyTextToClipboard } from "@/utils/clipboard";
import { API_BASE } from "@/utils/constants";
import { userFromStorage } from "@/utils/request";
import { api, errorMessage } from "@/utils/api";
import t from "@/locales/zh/apps";
import "./apps.css";

type Role = keyof typeof t.role;
type App = {
  slug: string;
  title: string;
  description: string;
  role: Role;
  url: string;
  owner: string;
  current: number;
  visits: number;
  visibility: keyof typeof t.access;
  shared: boolean;
};
type Detail = {
  members: { id: number; name: string; role: Role }[];
  releases: {
    build: string;
    filename: string;
    version: number;
    createdAt: string;
  }[];
  records: {
    collection: string;
    key: string;
    value: unknown;
    version: number;
  }[];
  files: { id: string; name: string; size: number }[];
  backups: string[];
  hasToken: boolean;
};
const base = (slug: string) => "/apps/" + encodeURIComponent(slug);
const storageKeyFor = (slug: string) =>
  "cg-app:" + (userFromStorage()?.id ?? 0) + ":" + slug;
const date = (time: string | number) => new Date(time).toLocaleString("zh-CN");

export function AppLogin() {
  return (
    <Navigate
      replace
      to={
        "/login?nt=1&redirectTo=" +
        encodeURIComponent(location.pathname + location.search + location.hash)
      }
    />
  );
}
export function OpenApp() {
  const { slug = "" } = useParams();
  const [error, setError] = useState("");
  const [app, setApp] = useState<{
    slug: string;
    session: string;
    title: string;
  }>();
  const frame = useRef<HTMLIFrameElement>(null);
  const storageKey = storageKeyFor(slug);
  useEffect(() => {
    let active = true;
    api
      .post<{ session: string; title: string }>(base(slug) + "/open")
      .then((value) => {
        if (active) setApp({ ...value, slug });
      })
      .catch((e) => {
        if (active) setError(errorMessage(e));
      });
    return () => {
      active = false;
    };
  }, [slug]);
  useEffect(() => {
    function save(event: MessageEvent) {
      if (
        !frame.current ||
        event.source !== frame.current.contentWindow ||
        event.origin !== "null"
      )
        return;
      const data = event.data;
      if (
        data?.type === "cg-storage" &&
        typeof data.value === "string" &&
        data.value.length <= 512000
      ) {
        try {
          localStorage.setItem(storageKey, data.value);
        } catch {
          /* Browser storage may be full. */
        }
      }
    }
    window.addEventListener("message", save);
    return () => window.removeEventListener("message", save);
  }, [storageKey]);
  if (app?.slug === slug) {
    const prefix =
      API_BASE +
      "/app-runtime/" +
      encodeURIComponent(slug) +
      "/" +
      app.session +
      "/";
    const relative = location.pathname.startsWith("/run/")
      ? location.pathname.split("/").slice(3).join("/")
      : "";
    return (
      <iframe
        ref={frame}
        className="cg-runtime fixed inset-0 z-[9999] w-full border-0 bg-white"
        title={app.title}
        name={localStorage.getItem(storageKey) || "{}"}
        sandbox="allow-scripts allow-downloads allow-forms allow-modals allow-popups"
        referrerPolicy="no-referrer"
        src={prefix + relative + location.search + location.hash}
      />
    );
  }
  return (
    <main className="grid h-dvh place-content-center gap-4 bg-theme-bg-chat text-theme-text-primary">
      {error || t.opening}
      {error && <Link to="/apps">{t.back}</Link>}
    </main>
  );
}

function Modal({
  title,
  children,
  close,
  busy,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      className="cg-apps rounded-2xl border border-theme-sidebar-border bg-theme-bg-chat text-theme-text-primary"
    >
      <header className="sticky top-0 z-10 flex w-full items-center justify-between bg-theme-bg-chat py-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        <button aria-label={t.close} disabled={busy} onClick={close}>
          <X size={18} />
        </button>
      </header>
      <fieldset disabled={busy} className="min-w-0">
        {children}
      </fieldset>
      {busy && <p role="status">{t.loading}</p>}
    </dialog>
  );
}
function Fields({ app }: { app?: App }) {
  return (
    <>
      <label>
        {t.titleLabel}
        <input name="title" required maxLength={80} defaultValue={app?.title} />
      </label>
      <label>
        {t.description}
        <input
          name="description"
          maxLength={300}
          defaultValue={app?.description}
        />
      </label>
      <label>
        {t.range}
        <select name="visibility" defaultValue={app?.visibility || "private"}>
          {Object.entries(t.access).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
function Cover({ app }: { app: App }) {
  const seed = [...app.slug].reduce((i, c) => i + c.charCodeAt(0), 0);
  const color = ["#15546a", "#35448a", "#195c50", "#624182", "#83402e"][
    seed % 5
  ];
  return (
    <div
      className="relative h-32 overflow-hidden text-[#fff]"
      style={{ backgroundColor: color }}
    >
      <svg
        className="absolute inset-0 h-full w-full"
        viewBox="0 0 320 128"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {Array.from({ length: 24 }, (_, i) => (
          <path
            key={i}
            d={`M-5 ${90 + i * 3} C80 ${10 + (seed % 100) + i * 6}, 170 ${210 - i * 9}, 335 ${i * 6 - 18}`}
            stroke="white"
            strokeOpacity={0.14 + i / 110}
            fill="none"
          />
        ))}
      </svg>
      <span className="absolute left-5 top-5 text-3xl font-semibold tracking-tight">
        {Array.from(app.title).slice(0, 2).join("")}
      </span>
      <span className="absolute bottom-4 left-5 rounded bg-black/30 px-2 py-1 font-mono text-xs">
        {app.slug}
      </span>
      <ArrowSquareOut className="absolute right-4 top-5" size={19} />
    </div>
  );
}

export default function Apps() {
  const [catalog, setCatalog] = useState<{ apps: App[] }>();
  const [tab, setTab] = useState(0),
    [page, setPage] = useState(0),
    [query, setQuery] = useState("");
  const [mode, setMode] = useState<
    | "idea"
    | "guide"
    | "create"
    | "manage"
    | "update"
    | "share"
    | "delete"
    | null
  >(new URLSearchParams(location.search).has("import") ? "create" : null);
  const [slug, setSlug] = useState(""),
    [detail, setDetail] = useState<Detail>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [guide, setGuide] = useState<{
      version: number;
      prompt: string;
      text: string;
    }>(),
    [token, setToken] = useState("");
  const app = catalog?.apps.find((a) => a.slug === slug);

  async function load() {
    const data = await api.get<{ apps: App[] }>("/apps");
    setCatalog({
      apps: data.apps.map((a) => ({
        ...a,
        url: new URL(a.url, location.origin).href,
      })),
    });
  }
  useEffect(() => {
    load().catch((e) => setError(errorMessage(e)));
  }, []);
  function close() {
    if (new URLSearchParams(location.search).has("import"))
      history.replaceState(history.state, "", location.pathname);
    setMode(null);
    setToken("");
    setError("");
    setNotice("");

    setPage(0);
    setDetail(undefined);
  }
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e, t.error));
    } finally {
      setBusy(false);
    }
  }
  async function manage(id: string) {
    setSlug(id);
    setMode("manage");
    setDetail(await api.get<Detail>(base(id) + "/manage"));
  }
  async function deleteApp() {
    const { cleaned } = await api.post<{ cleaned: boolean }>(
      base(slug) + "/delete",
      {
        build: detail?.releases[0]?.build,
      }
    );
    close();
    setCatalog(
      (current) =>
        current && { apps: current.apps.filter((item) => item.slug !== slug) }
    );
    setSlug("");
    setNotice(cleaned ? t.deleted : t.cleanupPending);
    localStorage.removeItem(storageKeyFor(slug));
  }
  async function act(action: string, body: unknown = {}) {
    const result = await api.post<{ token?: string }>(
      base(slug) + "/" + action,
      body
    );
    if (action === "token") setToken(result.token || "");
    await load();
    await manage(slug);
    setNotice(t.saved);
  }
  async function publish(data: FormData, target?: string) {
    const result = await api.post<{ slug?: string }>(
      target ? base(target) + "/update" : "/apps",
      data
    );
    await load();
    close();
    setSlug(result.slug || target || slug);
    setQuery("");
    setTab(1);
    setMode("share");
  }
  const visible = catalog?.apps.filter(
    (a) =>
      (tab === 0 || (tab === 1 ? a.role === "owner" : a.shared)) &&
      [a.title, a.owner, a.slug, a.description]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase().trim())
  );
  const alert = error ? (
    <p role="alert" className="mt-3 text-red-400 light:text-red-700">
      {error}
    </p>
  ) : notice ? (
    <p role="status" className="mt-3 text-teal-400 light:text-teal-700">
      {notice.startsWith("http") ? (
        <a target="_blank" rel="noreferrer" href={notice}>
          {t.previewReady}
        </a>
      ) : (
        notice
      )}
    </p>
  ) : null;
  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-theme-bg-chat text-theme-text-primary">
      {isMobile ? <SidebarMobileHeader /> : <Sidebar />}
      <main
        className={`cg-apps min-w-0 flex-1 overflow-y-auto px-4 pb-16 md:px-9 ${isMobile ? "pt-20" : "pt-10"}`}
      >
        <div className="mx-auto max-w-6xl">
          <header className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold">{t.title}</h1>
              <p className="mt-2 text-theme-text-secondary">{t.subtitle}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    setGuide(await api.get("/apps/guide"));
                    setMode("guide");
                  })
                }
              >
                <Code size={18} />
                {t.guide}
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  close();
                  setSlug("");
                  setMode("idea");
                }}
              >
                <Sparkle size={18} />
                {t.createAI}
              </button>
              <button
                className="primary"
                disabled={busy}
                onClick={() => {
                  close();
                  setSlug("");
                  setMode("create");
                }}
              >
                <Plus size={18} />
                {t.importProject}
              </button>
            </div>
          </header>
          <div className="mb-6 mt-7 flex flex-wrap-reverse items-center justify-between gap-3 border-b border-theme-sidebar-border pb-2">
            <nav>
              {t.tabs.map((label, i) => (
                <button
                  key={label}
                  aria-pressed={i === tab}
                  onClick={() => setTab(i)}
                >
                  {label}
                </button>
              ))}
            </nav>
            <div className="relative">
              <MagnifyingGlass size={18} className="absolute left-3 top-3" />
              <input
                aria-label={t.search}
                style={{ paddingLeft: 38 }}
                placeholder={t.search}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>
          {!mode && alert}
          {!catalog && !error && <p>{t.loading}</p>}
          {visible?.length === 0 && (
            <div className="grid place-items-center gap-3 rounded-xl border border-dashed border-theme-sidebar-border py-20 text-theme-text-secondary">
              <CloudArrowUp size={36} />
              {query ? t.noResults : t.empty}
            </div>
          )}
          <section className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {visible?.map((a) => (
              <article
                key={a.slug}
                className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-theme-sidebar-border"
              >
                <a
                  className="block flex-1 hover:bg-theme-sidebar-item-hover"
                  href={a.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Cover app={a} />
                  <div className="p-5">
                    <h2 className="truncate text-lg font-semibold">
                      {a.title}
                    </h2>
                    <p className="mt-2 line-clamp-2 break-words text-theme-text-secondary">
                      {a.description || t.access[a.visibility]}
                    </p>
                  </div>
                </a>
                <footer className="mx-4 flex items-center gap-1 border-t border-theme-sidebar-border py-2">
                  <span className="mr-auto truncate text-xs text-theme-text-secondary">
                    {a.owner} · {a.visits} {t.visits}
                  </span>
                  <button
                    title={t.link}
                    aria-label={t.link}
                    onClick={() => {
                      setSlug(a.slug);
                      setMode("share");
                    }}
                  >
                    <ShareNetwork size={18} />
                  </button>
                  {a.role === "owner" && (
                    <button onClick={() => run(() => manage(a.slug))}>
                      <SlidersHorizontal size={17} />
                      {t.manage}
                    </button>
                  )}
                </footer>
              </article>
            ))}
          </section>
        </div>
      </main>
      {mode && (
        <Modal
          close={close}
          busy={busy}
          title={
            mode === "idea"
              ? t.createAI
              : mode === "guide"
                ? t.guide
                : mode === "create"
                  ? t.importProject
                  : mode === "update"
                    ? t.update
                    : mode === "delete"
                      ? t.deleteApp
                      : app?.title || t.manage
          }
        >
          {mode === "guide" && guide && (
            <DevelopmentGuide run={run} guide={guide} />
          )}
          {(mode === "create" || mode === "idea" || mode === "update") && (
            <ImportProject
              run={run}
              creating={mode === "idea"}
              target={mode === "update" ? slug : undefined}
              publish={publish}
              busy={busy}
            >
              {mode !== "update" && (
                <>
                  <label>
                    {t.slug}
                    <div className="flex min-w-0 flex-wrap items-center gap-1">
                      <span className="break-all text-theme-text-secondary">
                        {location.origin}/run/
                      </span>
                      <input
                        className="flex-1"
                        style={{ minWidth: 120 }}
                        name="slug"
                        required
                        maxLength={40}
                        placeholder="my-app"
                        pattern="[a-z0-9\-]+"
                      />
                      <span>/</span>
                    </div>
                  </label>
                  <Fields />
                </>
              )}
            </ImportProject>
          )}
          {mode === "share" && app && (
            <div className="grid justify-items-center gap-4">
              <QRCodeSVG
                className="rounded-lg bg-white p-2"
                value={app.url}
                size={160}
              />
              <span className="break-all">{app.url}</span>
              {["localhost", "127.0.0.1", "[::1]"].includes(
                location.hostname
              ) && <small>{t.qrNote}</small>}
              <footer>
                <button
                  onClick={() =>
                    run(async () => {
                      await copyTextToClipboard(app.url);
                      setNotice(t.copied);
                    })
                  }
                >
                  <Copy size={16} />
                  {t.copy}
                </button>
                <a
                  className="btn primary"
                  target="_blank"
                  rel="noreferrer"
                  href={app.url}
                >
                  {t.open}
                </a>
              </footer>
            </div>
          )}
          {mode === "delete" && app && detail && (
            <>
              <p className="break-words font-semibold">
                {t.confirmDelete(app.title)}
              </p>
              <p className="mb-4 break-all text-theme-text-secondary">
                /run/{app.slug}/
              </p>
              <p>{t.deleteWarning}</p>
              <footer>
                <button
                  onClick={() => {
                    setError("");
                    setMode("manage");
                  }}
                >
                  {t.cancel}
                </button>
                <button
                  className="danger"
                  disabled={busy}
                  onClick={() => run(deleteApp)}
                >
                  {busy ? t.deleting : t.deleteConfirm}
                </button>
              </footer>
            </>
          )}
          {mode === "manage" && app && detail && (
            <>
              <nav>
                {t.pages.map((label, i) => (
                  <button
                    key={label}
                    aria-pressed={page === i}
                    onClick={() => {
                      setPage(i);
                      setNotice("");
                      setError("");
                    }}
                  >
                    {label}
                  </button>
                ))}
              </nav>
              {page === 0 && (
                <>
                  <footer>
                    <a
                      className="btn"
                      target="_blank"
                      rel="noreferrer"
                      href={app.url}
                    >
                      {t.open}
                    </a>
                    <button
                      className="primary"
                      onClick={() => {
                        setMode("update");
                        setNotice("");
                      }}
                    >
                      {t.update}
                    </button>
                  </footer>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const data = Object.fromEntries(
                        new FormData(e.currentTarget)
                      );
                      void run(() => act("settings", data));
                    }}
                  >
                    <Fields app={app} />
                    <footer>
                      <button>{t.save}</button>
                    </footer>
                  </form>
                  <details className="mt-4">
                    <summary>{t.deploy}</summary>
                    <pre>
                      POST {location.origin}/api/apps/{slug}/deploy
                    </pre>
                    {token && (
                      <>
                        <small>{t.once}</small>
                        <pre>{token}</pre>
                      </>
                    )}
                    <footer>
                      <button onClick={() => run(() => act("token"))}>
                        {detail.hasToken ? t.rotate : t.token}
                      </button>
                      {detail.hasToken && (
                        <button
                          onClick={() =>
                            run(() => act("token", { revoke: true }))
                          }
                        >
                          {t.revoke}
                        </button>
                      )}
                    </footer>
                  </details>
                  <footer className="border-t border-theme-sidebar-border pt-4">
                    <button
                      className="danger-outline"
                      disabled={busy}
                      onClick={() => {
                        setError("");
                        setNotice("");
                        setMode("delete");
                      }}
                    >
                      <Trash size={17} />
                      {t.deleteApp}
                    </button>
                  </footer>
                </>
              )}
              {page === 1 && (
                <>
                  <small>
                    {app.visibility === "private"
                      ? t.privateHint
                      : t.memberHint}
                  </small>
                  {app.visibility !== "private" && (
                    <form
                      className="flex flex-wrap gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const body = Object.fromEntries(
                          new FormData(e.currentTarget)
                        );
                        void run(() => act("invite", body));
                      }}
                    >
                      <input
                        required
                        name="username"
                        placeholder={t.username}
                        aria-label={t.username}
                      />
                      <select name="role" aria-label={t.range}>
                        <option value="viewer">{t.role.viewer}</option>
                        <option value="editor">{t.role.editor}</option>
                      </select>
                      <button className="primary">{t.invite}</button>
                    </form>
                  )}
                  {detail.members.map((m) => (
                    <div className="line" key={m.id}>
                      {m.name} · {t.role[m.role]}
                      {m.role !== "owner" && (
                        <button
                          onClick={() =>
                            run(() => act("remove", { userId: m.id }))
                          }
                        >
                          {t.remove}
                        </button>
                      )}
                    </div>
                  ))}
                </>
              )}
              {page === 2 && (
                <>
                  <footer>
                    <button
                      onClick={() => {
                        const link = document.createElement("a");
                        link.href = URL.createObjectURL(
                          new Blob([JSON.stringify(detail.records, null, 2)], {
                            type: "application/json",
                          })
                        );
                        link.download = slug + ".json";
                        link.click();
                        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
                      }}
                    >
                      {t.export}
                    </button>
                    <button
                      className="primary"
                      onClick={() => run(() => act("backup"))}
                    >
                      {t.backup}
                    </button>
                  </footer>
                  <h3>
                    {t.records} · {detail.records.length}
                  </h3>
                  {detail.records.map((r) => (
                    <details key={JSON.stringify([r.collection, r.key])}>
                      <summary>
                        {r.collection || t.dataKey} / {r.key} · v{r.version}
                      </summary>
                      <pre>{JSON.stringify(r.value, null, 2)}</pre>
                    </details>
                  ))}
                  <h3>
                    {t.attachments} · {detail.files.length}
                  </h3>
                  {detail.files.map((f) => (
                    <div key={f.id}>
                      {f.name} · {Math.ceil(f.size / 1024)} KB
                    </div>
                  ))}
                  <h3>{t.backups}</h3>
                  <small>{t.backupNote}</small>
                  {detail.backups.map((file) => (
                    <div className="line" key={file}>
                      {date(parseInt(file))}
                      <button
                        onClick={() =>
                          confirm(t.restoreConfirm) &&
                          run(() => act("restore", { file }))
                        }
                      >
                        {t.restore}
                      </button>
                    </div>
                  ))}
                </>
              )}
              {page === 3 && (
                <>
                  <small>{t.versions}</small>
                  {detail.releases.map((r) => (
                    <div className="line" key={r.version}>
                      <div>
                        v{r.version} · {r.filename}
                        <small>{date(r.createdAt)}</small>
                      </div>
                      {r.version === app.current ? (
                        t.current
                      ) : (
                        <button
                          onClick={() =>
                            confirm(t.rollbackConfirm) &&
                            run(() => act("rollback", { version: r.version }))
                          }
                        >
                          {t.rollback}
                        </button>
                      )}
                    </div>
                  ))}
                </>
              )}
            </>
          )}
          {alert}
        </Modal>
      )}
    </div>
  );
}
