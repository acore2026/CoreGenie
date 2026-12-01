export const longDate = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
});
export const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long" });
export const pad = (value: number) => String(value).padStart(2, "0");

export function formatTime(date: Date, seconds = true) {
  const hour = date.getHours();
  const time = (hour % 12 || 12) + ":" + pad(date.getMinutes());
  return (
    time +
    (seconds ? ":" + pad(date.getSeconds()) : "") +
    (hour < 12 ? " AM" : " PM")
  );
}
export function format24(date: Date) {
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map(pad)
    .join(":");
}
export function formatExportDate(date: Date) {
  return longDate.format(date) + " " + formatTime(date, false);
}
