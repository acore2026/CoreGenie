import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowSquareOut,
  ArrowRight,
  Bell,
  BellRinging,
  CaretLeft,
  CaretRight,
  CalendarBlank,
  ChatCircleText,
  MagnifyingGlass,
  Radio,
  Stack,
  TreeStructure,
  Flask,
  Handshake,
  Cpu,
  BookOpen,
} from "@phosphor-icons/react";
import { isMobile } from "react-device-detect";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type {
  Article,
  InsightsPage,
  Subscription,
} from "@coregenie/contracts/insights.mts";
import Sidebar, { SidebarMobileHeader } from "@/components/Sidebar";
import usePredefinedAgent from "@/hooks/usePredefinedAgent";
import archive from "@/locales/zh/insightNews.json";
import { PENDING_HELP_DRAFT } from "@/utils/constants";
import { api } from "@/utils/api";
import paths from "@/utils/paths";
import {
  Notes,
  Preferences,
  Options,
  categories,
  periods,
  roles,
  action,
  accent,
  primary,
  border,
  defaults,
} from "./Insights/Controls";
import { move, range, today } from "./Insights/calendar";

type Story = Article | (typeof archive)[number];
const icons = {
  overview: TreeStructure,
  research: Flask,
  standards: BookOpen,
  prototype: Cpu,
  ecosystem: Handshake,
};
const panel =
  "rounded-xl border border-theme-sidebar-border bg-white/[.025] light:bg-white";
const muted = "text-theme-text-secondary";
const ordered = [...archive].sort((a, b) => b.date.localeCompare(a.date));
export default function Insights() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { agents, selectAgent, loading } = usePredefinedAgent();
  const analyst = agents.find((a) => a.name === t("insights.title"));
  const page = useQuery({
    queryKey: ["insights"],
    queryFn: () => api.get<InsightsPage>("/insights"),
    refetchInterval: 300000,
    retry: 1,
  });
  const data = page.data;
  const [preferences, show] = useState(false);
  const [settings, setSettings] = useState<Subscription | null>(null);
  const saved = settings ?? data?.subscription;
  const [filters, filter] = useState<Subscription | null>(null);
  const selection = filters ?? (saved?.enabled ? saved : defaults);
  const { period, role, category } = selection;
  const [day, choose] = useState("");
  const [query, search] = useState("");
  const [discussion, open] = useState("");
  const historical = data?.mode === "off" && !data.feed;
  const items: Story[] = data?.feed?.articles ?? (historical ? ordered : []);
  const term = query.trim().toLowerCase();
  const relevant = items.filter(
    (a) =>
      (category === "all" || a.category === category) &&
      [a.title, a.summary, a.source, a.focus, a.insight]
        .join(" ")
        .toLowerCase()
        .includes(term)
  );
  const anchor = day || items[0]?.date || today();
  const { start, next, label } = range(anchor, period);
  const visible = relevant.filter((a) => a.date >= start && a.date < next);
  const focuses = [
    ...new Set(visible.flatMap((a) => a.focus.split(/\s*[、·，,；;]\s*/))),
  ].slice(0, 6);
  function research(item: Story) {
    if (!analyst) return;
    const prompt = t("insights.prompt", { ...item });
    selectAgent(analyst.id);
    sessionStorage.setItem(
      PENDING_HELP_DRAFT,
      JSON.stringify({ prompt, agentId: analyst.id })
    );
    navigate(paths.home());
  }
  const updated = data?.feed?.publishedAt;
  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-theme-bg-chat text-theme-text-primary">
      {isMobile ? <SidebarMobileHeader /> : <Sidebar />}
      <main
        className={`min-w-0 flex-1 overflow-auto px-4 pb-16 sm:px-7 lg:px-9 ${isMobile ? "pt-20" : "pt-9"} light:bg-slate-50`}
      >
        <div className="mx-auto max-w-[1100px]">
          <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div
                className={
                  "mb-2 flex items-center gap-2 text-xs font-medium " + accent
                }
              >
                <Radio size={18} weight="bold" />
                6G · {t("insights.ai")}
                {updated && (
                  <span className={muted}>
                    /{" "}
                    {t("insights.updated", {
                      time: new Date(updated).toLocaleString("zh-CN", {
                        timeZone: "Asia/Shanghai",
                        month: "2-digit",
                        day: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: false,
                      }),
                    })}
                  </span>
                )}
              </div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
                {t("insights.title")}
              </h1>
              <p className={"mt-2 hidden text-sm leading-6 sm:block " + muted}>
                {t("insights.description")}
              </p>
            </div>
            <button
              className={primary}
              disabled={!data}
              onClick={() => show(true)}
            >
              {saved?.enabled ? <BellRinging size={18} /> : <Bell size={18} />}
              {t("insights.subscribe")}
              {saved?.enabled &&
                " · " + t("insights." + saved.period + "Digest")}
            </button>
          </header>
          {page.isPending && <p role="status">{t("insights.loading")}</p>}
          {page.isError && (
            <p role="alert">
              {t("insights.failed")}{" "}
              <button
                className={action}
                disabled={page.isFetching}
                onClick={() => void page.refetch()}
              >
                {t("insights.retry")}
              </button>
            </p>
          )}
          {data && (
            <>
              {data.issue && (
                <p
                  className="mb-3 text-amber-500 light:text-amber-800"
                  role="alert"
                >
                  {t("insights.syncIssue")}
                </p>
              )}
              {historical && (
                <p className={"mb-3 text-sm " + muted}>
                  {t("insights.archived")}
                </p>
              )}
              <div
                className={
                  panel +
                  " mb-5 flex flex-wrap items-center gap-x-5 gap-y-2 p-2"
                }
              >
                <Options
                  values={periods}
                  value={period}
                  onChange={(period) => filter({ ...selection, period })}
                />
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    className={action + " !px-2"}
                    aria-label={t("insights.previous")}
                    onClick={() => choose(move(start, period, -1))}
                  >
                    <CaretLeft />
                  </button>
                  <label className="relative flex h-10 items-center gap-2 rounded-md px-1 font-mono text-sm focus-within:ring-2 focus-within:ring-cyan-500">
                    <CalendarBlank size={17} />
                    {label}
                    <input
                      type="date"
                      className="absolute inset-0 w-full cursor-pointer opacity-0"
                      aria-label={t("insights.date")}
                      max={today()}
                      value={anchor}
                      onClick={(e) => e.currentTarget.showPicker?.()}
                      onChange={(e) => choose(e.target.value)}
                    />
                  </label>
                  <button
                    className={action + " !px-2"}
                    aria-label={t("insights.next")}
                    disabled={next > today()}
                    onClick={() => choose(next)}
                  >
                    <CaretRight />
                  </button>
                  <button
                    className={action + " !px-2 " + accent}
                    disabled={start <= today() && next > today()}
                    onClick={() => choose(today())}
                  >
                    {t("insights.current")}
                  </button>
                </div>
                <label
                  className={
                    border +
                    " ml-auto flex min-h-10 w-full items-center gap-2 px-3 focus-within:ring-2 focus-within:ring-cyan-500 md:w-64"
                  }
                >
                  <MagnifyingGlass className={muted} />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                    aria-label={t("insights.search")}
                    placeholder={t("insights.search")}
                    className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                  />
                </label>
              </div>
              <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_264px]">
                <aside className="space-y-4 xl:sticky xl:top-6 xl:col-start-2 xl:row-start-1">
                  {!historical && (
                    <section className={panel + " p-3"}>
                      <h2 className="mb-2 px-2 text-sm font-semibold">
                        {t("insights.role")}
                      </h2>
                      <div className="flex flex-wrap gap-1 xl:flex-col">
                        {roles.map((key) => {
                          const Icon = icons[key];
                          return (
                            <button
                              key={key}
                              className={
                                action +
                                " !justify-start " +
                                (key === role
                                  ? "bg-cyan-400/10 " + accent
                                  : muted)
                              }
                              aria-pressed={key === role}
                              onClick={() =>
                                filter({ ...selection, role: key })
                              }
                            >
                              <Icon size={18} />
                              {t("insights." + key)}
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}
                  {data.feed && (
                    <section className={panel + " hidden p-5 xl:block"}>
                      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                        <Stack size={18} />
                        {t("insights.coverage")}
                      </h2>
                      <Sources data={data} />
                    </section>
                  )}
                  {focuses.length > 0 && (
                    <section className={panel + " hidden p-5 xl:block"}>
                      <h2 className="mb-2 text-sm font-semibold">
                        {t("insights.focus")}
                      </h2>
                      <div className="flex flex-wrap gap-1">
                        {focuses.map((x) => (
                          <button
                            className={action + " !px-2 " + accent}
                            key={x}
                            aria-pressed={term === x.toLowerCase()}
                            onClick={() => search(query === x ? "" : x)}
                          >
                            #{x}
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                </aside>
                <section className="min-w-0 space-y-4 xl:col-start-1 xl:row-start-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Options
                      values={categories}
                      value={category}
                      onChange={(category) =>
                        filter({ ...selection, category })
                      }
                    />
                    <span className={"text-sm " + muted}>
                      {t("insights.total", { count: visible.length })}
                    </span>
                  </div>
                  {!visible.length && (
                    <div className={panel + " px-5 py-14 text-center"}>
                      <p className={"mb-3 " + muted}>
                        {t(
                          !items.length
                            ? data.mode === "green" && !data.feed
                              ? "insights.pending"
                              : "insights.empty"
                            : "insights.noItems"
                        )}
                      </p>
                      {items.length > 0 && (
                        <button
                          className={action + " " + accent}
                          onClick={() => {
                            if (!relevant.length) {
                              filter({ ...selection, category: "all" });
                              search("");
                            }
                            choose((relevant[0] ?? items[0]).date);
                          }}
                        >
                          {t(
                            relevant.length
                              ? "insights.latest"
                              : "insights.reset"
                          )}
                        </button>
                      )}
                    </div>
                  )}
                  {visible.map((item) => (
                    <article key={item.url} className={panel + " p-4 sm:p-6"}>
                      <div
                        className={
                          "flex flex-wrap items-center gap-x-3 gap-y-1 text-xs " +
                          muted
                        }
                      >
                        <span
                          className={
                            "rounded-md px-2 py-1 font-medium " +
                            (item.category === "devices"
                              ? "bg-cyan-500/10 " + accent
                              : "bg-violet-400/10 text-violet-300 light:text-violet-800")
                          }
                        >
                          {t("insights." + item.category)}
                        </span>
                        <span>{item.source}</span>
                        <time className="font-mono">{item.date}</time>
                        <a
                          className={
                            "ml-auto inline-flex min-h-9 items-center gap-1 rounded hover:underline focus-visible:ring-2 " +
                            accent
                          }
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={t("insights.source") + " · " + item.title}
                        >
                          {t("insights.source")}
                          <ArrowSquareOut size={15} />
                        </a>
                      </div>
                      <h2 className="my-2 text-xl font-semibold leading-8">
                        {item.title}
                      </h2>
                      <p className={"text-[15px] leading-7 " + muted}>
                        {item.summary}
                      </p>
                      <div className="mt-4 rounded-lg border-l-[3px] border-cyan-600 bg-cyan-400/[.06] px-4 py-3 light:bg-cyan-50/70">
                        <h3
                          className={
                            "mb-1 flex flex-wrap items-center gap-x-3 text-sm font-semibold " +
                            accent
                          }
                        >
                          {t("insights.network")}
                          <span className="text-xs font-normal">
                            {item.focus}
                          </span>
                        </h3>
                        <p className="text-sm leading-6">{item.insight}</p>
                        {"perspectives" in item && role !== "overview" && (
                          <p className="mt-3 border-t border-cyan-600/20 pt-3 text-sm leading-6">
                            <strong className={accent + " mr-2"}>
                              {t("insights." + role)}
                            </strong>
                            {item.perspectives[role]}
                          </p>
                        )}
                      </div>
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-1">
                        {!historical && (
                          <button
                            className={action + " " + muted}
                            aria-expanded={discussion === item.url}
                            onClick={() =>
                              open(discussion === item.url ? "" : item.url)
                            }
                          >
                            <ChatCircleText size={18} />
                            {t("insights.human")} {data.counts[item.url] ?? 0}
                          </button>
                        )}
                        {analyst && (
                          <button
                            className={action + " ml-auto " + accent}
                            disabled={loading}
                            onClick={() => research(item)}
                          >
                            {t("insights.action")}
                            <ArrowRight />
                          </button>
                        )}
                      </div>
                      {discussion === item.url && (
                        <Notes
                          url={item.url}
                          refresh={() => void page.refetch()}
                        />
                      )}
                    </article>
                  ))}
                  {data.feed && (
                    <details className={panel + " p-4 xl:hidden"}>
                      <summary className="cursor-pointer text-sm font-semibold">
                        {t("insights.coverage")}
                      </summary>
                      <Sources data={data} />
                    </details>
                  )}
                </section>
              </div>
              {preferences && (
                <Preferences
                  value={saved ?? null}
                  close={() => show(false)}
                  apply={(v) => {
                    setSettings(v);
                    filter(null);
                    choose("");
                    search("");
                    show(false);
                    void page.refetch();
                  }}
                />
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
function Sources({ data }: { data: InsightsPage }) {
  const { t } = useTranslation();
  return (
    <>
      {data.feed?.sources.map((s) => (
        <div
          key={s.name}
          className="flex flex-wrap justify-between gap-1 py-2 text-sm"
        >
          <span>{s.name}</span>
          <span
            className={
              s.status === "ok" ? muted : "text-amber-400 light:text-amber-800"
            }
          >
            {s.read > 0 && t("insights.readCount", { count: s.read })}{" "}
            {s.status !== "ok" &&
              t("insights." + (s.status === "empty" ? "noNew" : s.status))}
          </span>
        </div>
      ))}
      <p className={"mt-3 text-xs leading-5 " + muted}>
        {t("insights.sourceHint")}
      </p>
    </>
  );
}
