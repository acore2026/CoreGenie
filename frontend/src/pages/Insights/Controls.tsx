import { useState, useRef, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import type {
  Subscription,
  InsightNote,
} from "@coregenie/contracts/insights.mts";
import { api } from "@/utils/api";

export const categories = ["all", "devices", "services"] as const;
export const roles = [
  "overview",
  "research",
  "standards",
  "prototype",
  "ecosystem",
] as const;
export const periods = ["day", "week", "month"] as const;
export const defaults: Subscription = {
  category: "all",
  period: "week",
  role: "overview",
  enabled: false,
};
export const action =
  "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium hover:bg-cyan-400/10 focus-visible:ring-2 focus-visible:ring-cyan-500 disabled:opacity-40 disabled:cursor-not-allowed";
export const primary = action + " bg-cyan-700 !text-white hover:!bg-cyan-800";
export const border = "border border-theme-sidebar-border rounded-lg";
export const accent = "text-cyan-300 light:text-cyan-800";
export function Options<T extends string>({
  values,
  value,
  onChange,
  digest = false,
}: {
  values: readonly T[];
  value: T;
  onChange: (v: T) => void;
  digest?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="inline-flex flex-wrap gap-1">
      {values.map((key) => (
        <button
          type="button"
          key={key}
          aria-pressed={value === key}
          className={
            action +
            " " +
            (key === value
              ? "bg-cyan-400/10 " + accent
              : "text-theme-text-secondary")
          }
          onClick={() => onChange(key)}
        >
          {t(`insights.${key}${digest ? "Digest" : ""}`)}
        </button>
      ))}
    </div>
  );
}
export function Preferences({
  value,
  close,
  apply,
}: {
  value: Subscription | null;
  close: () => void;
  apply: (v: Subscription) => void;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const [choice, set] = useState(value ?? { ...defaults, enabled: true });
  const save = useMutation({
    mutationFn: () => api.put<Subscription>("/insights/subscription", choice),
    onSuccess: apply,
  });
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="insight-subscription"
      onCancel={(e) => {
        e.preventDefault();
        if (!save.isPending) close();
      }}
      className="w-[min(94vw,510px)] rounded-2xl bg-theme-bg-chat p-6 text-theme-text-primary backdrop:bg-black/55"
    >
      <h2 id="insight-subscription" className="mb-4 text-xl font-semibold">
        {t("insights.subscribe")}
      </h2>
      <fieldset disabled={save.isPending} className="space-y-4">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="h-4 w-4 accent-cyan-600"
            checked={choice.enabled}
            onChange={(e) => set({ ...choice, enabled: e.target.checked })}
          />
          {t("insights.enabled")}
        </label>
        <div>
          <p className="mb-1 text-sm text-theme-text-secondary">
            {t("insights.period")}
          </p>
          <Options
            values={periods}
            value={choice.period}
            digest
            onChange={(period) => set({ ...choice, period })}
          />
        </div>
        <div>
          <p className="mb-1 text-sm text-theme-text-secondary">
            {t("insights.category")}
          </p>
          <Options
            values={categories}
            value={choice.category}
            onChange={(category) => set({ ...choice, category })}
          />
        </div>
        <div>
          <p className="mb-1 text-sm text-theme-text-secondary">
            {t("insights.role")}
          </p>
          <Options
            values={roles}
            value={choice.role}
            onChange={(role) => set({ ...choice, role })}
          />
        </div>
        <p className="text-sm leading-6 text-theme-text-secondary">
          {t("insights.preferences")}
        </p>
        {save.isError && <p role="alert">{t("insights.failed")}</p>}
        <div className="flex justify-end gap-2">
          <button className={action} onClick={close}>
            {t("insights.cancel")}
          </button>
          <button className={primary} onClick={() => save.mutate()}>
            {t(save.isPending ? "insights.saving" : "insights.save")}
          </button>
        </div>
      </fieldset>
    </dialog>
  );
}
export function Notes({ url, refresh }: { url: string; refresh: () => void }) {
  const { t } = useTranslation();
  const [section, setSection] = useState<InsightNote["section"]>("insight");
  const [text, setText] = useState("");
  const notes = useQuery({
    queryKey: ["insight-notes", url],
    queryFn: () =>
      api.get<InsightNote[]>("/insights/notes?url=" + encodeURIComponent(url)),
  });
  const change = useMutation({
    mutationFn: async (id?: number) =>
      id
        ? api.delete("/insights/notes/" + id)
        : api.post("/insights/notes", { url, section, text }),
    onSuccess: (_, id) => {
      if (!id) setText("");
      void notes.refetch();
      refresh();
    },
  });
  return (
    <div className="mt-3 space-y-3 border-t border-theme-sidebar-border pt-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{t("insights.human")}</strong>
        <Options
          values={["summary", "insight"] as const}
          value={section}
          onChange={setSection}
        />
      </div>
      <textarea
        maxLength={800}
        rows={3}
        className={
          border +
          " w-full bg-transparent p-3 focus-visible:ring-2 focus-visible:ring-cyan-500"
        }
        disabled={change.isPending}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label={t("insights.human")}
        placeholder={t("insights.placeholder")}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-theme-text-secondary">
          {t("insights.noteHint")}
        </p>
        <button
          className={primary}
          disabled={change.isPending || !text.trim()}
          onClick={() => change.mutate(undefined)}
        >
          {t(change.isPending ? "insights.saving" : "insights.publish")}
        </button>
      </div>
      {(change.isError || notes.isError) && (
        <p role="alert">{t("insights.failed")}</p>
      )}
      {notes.isPending && <p>{t("insights.loadingNotes")}</p>}
      {notes.data?.length === 0 && (
        <p className="text-theme-text-secondary">{t("insights.noNotes")}</p>
      )}
      {notes.data?.length === 100 && <p>{t("insights.noteLimit")}</p>}
      {notes.data?.map((note) => (
        <div
          key={note.id}
          className="border-t border-theme-sidebar-border pt-2"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs text-theme-text-secondary">
            <b>{note.author}</b>
            <span>{t("insights." + note.section)}</span>
            <time>{new Date(note.createdAt).toLocaleString("zh-CN")}</time>
            {note.own && (
              <button
                className={action + " ml-auto"}
                disabled={change.isPending}
                onClick={() => change.mutate(note.id)}
              >
                {t("insights.remove")}
              </button>
            )}
          </div>
          <p className="whitespace-pre-wrap break-words py-2 leading-6">
            {note.text}
          </p>
        </div>
      ))}
    </div>
  );
}
