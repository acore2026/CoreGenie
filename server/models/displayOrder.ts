import prisma from "../utils/prisma/index.js";

type ListKind = "agents" | "quick-tasks" | "commands";

function sortItems<T extends { id: number }>(items: T[], ids: number[]) {
  const rank = new Map(ids.map((id, index) => [id, index]));
  return [...items].sort(
    (a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity)
  );
}

const DisplayOrder = {
  async ids(kind: ListKind): Promise<number[]> {
    const record = await prisma.system_settings.findUnique({
      where: { label: `display_order_${kind}` },
    });
    try {
      const ids = JSON.parse(record?.value || "[]");
      return Array.isArray(ids) ? ids.filter(Number.isInteger) : [];
    } catch {
      return [];
    }
  },
  async apply<T extends { id: number }>(kind: ListKind, items: T[]) {
    return sortItems(items, await this.ids(kind));
  },
  async save(kind: ListKind, ids: number[]) {
    if (
      !["agents", "quick-tasks", "commands"].includes(kind) ||
      !Array.isArray(ids) ||
      ids.length > 10000 ||
      ids.some((id) => !Number.isInteger(id) || id < 1) ||
      new Set(ids).size !== ids.length
    )
      throw new Error("显示顺序无效，请刷新后重试。");
    const where = { id: { in: ids } };
    const select = { id: true };
    const records =
      kind === "commands"
        ? await prisma.slash_command_presets.findMany({
            where: { ...where, uid: 0 },
            select,
          })
        : kind === "agents"
          ? await prisma.predefined_agents.findMany({ where, select })
          : await prisma.predefined_quick_tasks.findMany({ where, select });
    if (records.length !== ids.length)
      throw new Error("列表已发生变化，请刷新后重新排序。");
    await prisma.system_settings.upsert({
      where: { label: `display_order_${kind}` },
      create: { label: `display_order_${kind}`, value: JSON.stringify(ids) },
      update: { value: JSON.stringify(ids), lastUpdatedAt: new Date() },
    });
  },
};

export { DisplayOrder, sortItems };
