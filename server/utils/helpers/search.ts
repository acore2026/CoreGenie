import { Workspace } from "../../models/workspace.ts";
import { WorkspaceThread } from "../../models/workspaceThread.ts";
import { threadVisibility } from "../../models/threadLifecycle.ts";
import levenshtein from "fast-levenshtein";

export async function searchWorkspaceAndThreads(
  searchTerm: string,
  user: Parameters<typeof Workspace.whereWithUser>[0] | null = null
) {
  const query = String(searchTerm).trim().toLowerCase();
  if (query.length < 3) return { workspaces: [], threads: [] };
  const matches = (name: string) => {
    const normalized = name.toLowerCase();
    return (
      normalized.includes(query) || levenshtein.get(normalized, query) <= 3
    );
  };
  const accessible = user
    ? await Workspace.whereWithUser(user)
    : await Workspace.where();
  const threads = await WorkspaceThread.where(
    user
      ? {
          workspace_id: { in: accessible.map(({ id }) => id) },
          ...threadVisibility(user.id),
        }
      : {},
    null,
    null,
    {
      workspace: { select: { slug: true, name: true } },
      user: { select: { username: true } },
    }
  );
  return {
    workspaces: accessible
      .filter(({ name }) => matches(name))
      .map(({ slug, name }) => ({ slug, name })),
    threads: threads
      .filter(({ name }) => matches(name))
      .map(({ slug, name, workspace, user: owner }) => ({
        slug,
        name,
        workspace,
        owner,
      })),
  };
}
