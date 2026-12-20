import { data } from "react-router";
import { classificationSchema, confirmationSchema } from "../../../shared/models/prClassification";
import { canClassifyChanges } from "../../../shared/util/changesAccess";
import { evidencePreviewSchema } from "../../../shared/models/prEvidence";
import { changeDetailSchema, changeNumberSchema } from "../../../shared/models/changes";
import { apiBase, authenticatedFetch } from "../config";
import { requireAdminSession } from "../utils/adminAccess.server";
import type { Route } from "./+types/app.api.repository.$repoRef.changes.$number";

// Fail inside the detail view, without replacing a working list with an error page.
export async function loader({ request, params, url }: Route.LoaderArgs) {
  const session = await requireAdminSession(request, url);
  const number = changeNumberSchema.safeParse(params.number);
  if (!number.success) return { error: "Invalid pull request number." };
  const view = url.searchParams.get("view");
  const classification = view === "classification";
  const evidence = view === "evidence";
  if ((evidence || classification) && !canClassifyChanges(session.role))
    return data({ error: "Admin access is required for classification." }, { status: 403 });
  try {
    const response = await authenticatedFetch(
      `${apiBase()}/api/repository/${encodeURIComponent(params.repoRef)}/explore/changes/${number.data}${classification ? "/classification" : evidence ? "/evidence" : ""}`,
      session.token,
      { request, signal: request.signal },
    );
    if (response.status === 404) return { error: "Merged pull request not found." };
    if (response.status === 403 || response.status === 401)
      return { error: "You don’t have access to this pull request." };
    if (classification && response.status === 409)
      return { error: "A run is in progress or was interrupted. Refresh before retrying." };
    if (!response.ok) return { error: "Couldn’t load pull request." };
    const raw = await response.json();
    const result = classification
      ? { classification: classificationSchema.parse(raw) }
      : evidence
        ? { evidence: evidencePreviewSchema.parse(raw) }
        : { detail: changeDetailSchema.parse(raw) };
    return data(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (request.signal.aborted) throw error;
    return { error: "Couldn’t load pull request." };
  }
}

export async function action({ request, params, url }: Route.ActionArgs) {
  const session = await requireAdminSession(request, url);
  const number = changeNumberSchema.safeParse(params.number);
  if (
    request.method !== "POST" ||
    url.searchParams.get("view") !== "classification" ||
    request.headers.get("Origin") !== url.origin ||
    !canClassifyChanges(session.role)
  ) {
    return new Response(null, { status: 403 });
  }
  const confirm = confirmationSchema.safeParse(await request.json().catch(() => null));
  if (!number.success || !confirm.success) return new Response(null, { status: 400 });
  try {
    const response = await authenticatedFetch(
      `${apiBase()}/api/repository/${encodeURIComponent(params.repoRef)}/explore/changes/${number.data}/classification`,
      session.token,
      {
        request,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(confirm.data),
        timeoutMs: 100000,
        retryCount: 0,
      },
    );
    if (!response.ok) return new Response(null, { status: response.status });
    return Response.json(classificationSchema.parse(await response.json()), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
