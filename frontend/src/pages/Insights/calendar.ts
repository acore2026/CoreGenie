import type { Subscription } from "@coregenie/contracts/insights.mts";
type Period = Subscription["period"];
export const today = () =>
  new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const iso = (d: Date) => d.toISOString().slice(0, 10);
export function move(day: string, period: Period, n: number) {
  const d = new Date(day);
  if (period === "month") d.setUTCMonth(d.getUTCMonth() + n, 1);
  else d.setUTCDate(d.getUTCDate() + n * (period === "week" ? 7 : 1));
  return iso(d);
}
export function range(day: string, period: Period) {
  const start =
    period === "month"
      ? day.slice(0, 7) + "-01"
      : period === "week"
        ? move(day, "day", -((new Date(day).getUTCDay() + 6) % 7))
        : day;
  const next = move(start, period, 1);
  const end = move(next, "day", -1);
  const label =
    period === "month"
      ? day.slice(0, 7)
      : period === "week"
        ? start +
          " – " +
          (start.slice(0, 4) === end.slice(0, 4) ? end.slice(5) : end)
        : start;
  return { start, next, label };
}
