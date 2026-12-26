import { z } from "zod";

export const category = z.enum(["devices", "services"]);
export const role = z.enum(["research", "standards", "prototype", "ecosystem"]);
export const subscription = z.object({
  enabled: z.boolean(),
  category: z.enum(["all", ...category.options]),
  period: z.enum(["day", "week", "month"]),
  role: z.enum(["overview", ...role.options]),
});
export const analysis = z.object({
  category,
  title: z.string().trim().min(5).max(120),
  summary: z.string().trim().min(20).max(800),
  insight: z.string().trim().min(15).max(600),
  focus: z.string().trim().min(2).max(60),
  perspectives: z.record(role, z.string().trim().min(5).max(320)),
});
export const article = analysis.extend({
  date: z.iso.date(),
  source: z.string().min(1).max(80),
  url: z.url({ protocol: /^https$/ }).max(1200),
});
export const feed = z.object({
  version: z.literal(1),
  publishedAt: z.iso.datetime(),
  articles: z.array(article).max(600),
  sources: z
    .array(
      z.object({
        name: z.string().max(80),
        read: z.number().int().nonnegative(),
        status: z.enum(["ok", "unavailable", "empty", "restricted"]),
      })
    )
    .max(50),
});
export type Article = z.infer<typeof article>;
export type InsightFeed = z.infer<typeof feed>;
export type Subscription = z.infer<typeof subscription>;
export interface InsightNote {
  id: number;
  url: string;
  author: string;
  own: boolean;
  text: string;
  createdAt: string;
  section: "summary" | "insight";
}
export interface InsightsPage {
  feed: InsightFeed | null;
  subscription: Subscription | null;
  counts: Record<string, number>;
  mode: "blue" | "green" | "off";
  issue: "sync" | "generation" | null;
}
