import { changeDetailSchema, changeNumberSchema } from "../../../shared/models/changes";
import { apiBase, authenticatedFetch } from "../config";
import { requireUserSession } from "../utils/session.server";
import type { Route } from "./+types/app.api.repository.$repoRef.changes.$number";

// Fail inside the detail view, without replacing a working list with an error page.
export async function loader({ request, params, url }: Route.LoaderArgs) {
  const session = await requireUserSession(request, url);
  const number = changeNumberSchema.safeParse(params.number);
  if (!number.success) return { error: "Invalid pull request number." };
  try {
    const response = await authenticatedFetch(
      `${apiBase()}/api/repository/${encodeURIComponent(params.repoRef)}/explore/changes/${number.data}`,
      session.token,
      { request, signal: request.signal },
    );
    if (response.status === 404) return { error: "Merged pull request not found." };
    if (response.status === 403 || response.status === 401)
      return { error: "You don’t have access to this pull request." };
    if (!response.ok) return { error: "Couldn’t load pull request." };
    return { detail: changeDetailSchema.parse(await response.json()) };
  } catch (error) {
    if (request.signal.aborted) throw error;
    return { error: "Couldn’t load pull request." };
  }
}
