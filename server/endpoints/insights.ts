import type { Router, Response } from "express";
import { z } from "zod";
import { subscription, type InsightsPage } from "@coregenie/contracts/insights";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import {
  typedHandler,
  type TypedHandlerSchemas,
  type TypedRequest,
} from "../utils/http/typedHandler.ts";
import prisma from "../utils/prisma/index.ts";
import {
  readFeed,
  syncAllowed,
  mode,
  syncIssue,
} from "../services/insights/store.ts";

function reader<B, Q, P>(
  schemas: TypedHandlerSchemas<B, Q, P>,
  action: (
    req: TypedRequest<B, Q, P>,
    id: number | null,
    res: Response
  ) => Promise<unknown>
) {
  return typedHandler(schemas, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const id: number | null = res.locals.user?.id ?? null;
    if (res.locals.multiUserMode && !id) return res.sendStatus(401);
    try {
      return await action(req, id, res);
    } catch (error) {
      console.error(
        "[insights]",
        error instanceof Error ? error.name : "unknown"
      );
      return res
        .status(500)
        .json({ error: "暂时无法读写洞察数据，请稍后重试。" });
    }
  });
}
const owner = (id: number | null) => (id === null ? "single" : "user:" + id);
const url = z.string().max(1200);
const section = z.enum(["summary", "insight"]);
export function insightEndpoints(app: Router) {
  app.get("/insights/export", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!syncAllowed(req.header("Authorization"))) return res.sendStatus(403);
    try {
      const data = await readFeed();
      if (!data) return res.sendStatus(503);
      return res.json(data);
    } catch {
      return res.sendStatus(503);
    }
  });
  app.get(
    "/insights",
    [validatedRequest],
    reader({}, async (_, id, res) => {
      const data = await readFeed();
      const settings = await prisma.insight_subscriptions.findUnique({
        where: { owner: owner(id) },
      });
      const counts = data
        ? await prisma.insight_notes.groupBy({
            by: ["url"],
            where: { url: { in: data.articles.map((a) => a.url) } },
            _count: { _all: true },
          })
        : [];
      const output: InsightsPage = {
        feed: data,
        mode: mode(),
        issue: syncIssue() ? "sync" : null,
        subscription: settings ? subscription.parse(settings) : null,
        counts: Object.fromEntries(counts.map((c) => [c.url, c._count._all])),
      };
      return res.json(output);
    })
  );
  app.put(
    "/insights/subscription",
    [validatedRequest],
    reader({ body: subscription }, async ({ body }, id, res) => {
      const key = owner(id);
      await prisma.insight_subscriptions.upsert({
        where: { owner: key },
        create: { owner: key, userId: id, ...body },
        update: body,
      });
      return res.json(body);
    })
  );
  app.get(
    "/insights/notes",
    [validatedRequest],
    reader({ query: z.object({ url }) }, async ({ query }, id, res) => {
      const rows = await prisma.insight_notes.findMany({
        where: { url: query.url },
        orderBy: { createdAt: "desc" },
        take: 100,
        include: { user: { select: { displayName: true, username: true } } },
      });
      return res.json(
        rows.map(({ userId, user, ...note }) => ({
          ...note,
          author: user?.displayName || user?.username || "本地用户",
          own: userId === id,
        }))
      );
    })
  );
  app.post(
    "/insights/notes",
    [validatedRequest],
    reader(
      {
        body: z.object({
          url,
          section,
          text: z.string().trim().min(1).max(800),
        }),
      },
      async ({ body }, id, res) => {
        if (!(await readFeed())?.articles.some((a) => a.url === body.url))
          return res.sendStatus(404);
        const note = await prisma.insight_notes.create({
          data: { ...body, userId: id },
        });
        return res.json({ id: note.id });
      }
    )
  );
  app.delete(
    "/insights/notes/:id",
    [validatedRequest],
    reader(
      { params: z.object({ id: z.coerce.number().int().positive() }) },
      async ({ params }, id, res) => {
        const { count } = await prisma.insight_notes.deleteMany({
          where: { id: params.id, userId: id },
        });
        return count ? res.json({ removed: true }) : res.sendStatus(404);
      }
    )
  );
}
