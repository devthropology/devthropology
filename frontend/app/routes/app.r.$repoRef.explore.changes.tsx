import {
  data,
  isRouteErrorResponse,
  Link,
  useOutletContext,
  useRevalidator,
  type ShouldRevalidateFunctionArgs,
} from "react-router";
import {
  changesQuerySchema,
  changesResponseSchema,
  changesTimeZone,
} from "../../../shared/models/changes";
import { canClassifyChanges } from "../../../shared/util/changesAccess";
import { apiBase, authenticatedFetch } from "../config";
import { ChangesPage } from "../pages/changes";
import { requireAdminSession } from "../utils/adminAccess.server";
import type { RepositoryDetails } from "./types";
import type { Route } from "./+types/app.r.$repoRef.explore.changes";

export const meta = () => [{ title: "Changes" }];

// Selecting a PR loads just the separate detail resource, never the list again.
export function shouldRevalidate({
  currentUrl,
  nextUrl,
  formMethod,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  if (
    formMethod ||
    currentUrl.pathname !== nextUrl.pathname ||
    (currentUrl.searchParams.get("pr") === nextUrl.searchParams.get("pr") &&
      currentUrl.searchParams.get("view") === nextUrl.searchParams.get("view"))
  )
    return defaultShouldRevalidate;
  const current = new URLSearchParams(currentUrl.search);
  const next = new URLSearchParams(nextUrl.search);
  for (const key of ["pr", "view"]) {
    current.delete(key);
    next.delete(key);
  }
  return current.toString() === next.toString() ? false : defaultShouldRevalidate;
}

export async function loader({ request, params, url }: Route.LoaderArgs) {
  const session = await requireAdminSession(request, url);
  const canClassify = canClassifyChanges(session.role);
  if (url.searchParams.get("table") === "classification" && !canClassify)
    throw new Response(null, { status: 403 });
  // Both endpoints are inclusive calendar days, like the dates shown in the table.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: changesTimeZone }).format(new Date());
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - 29);
  const filters = new URLSearchParams();
  for (const key of Object.keys(changesQuerySchema.shape)) {
    const value = url.searchParams.get(key);
    if (value !== null) filters.set(key, value);
  }
  if (!filters.has("startDate")) filters.set("startDate", start.toISOString().slice(0, 10));
  if (!filters.has("endDate")) filters.set("endDate", today);
  const query = changesQuerySchema.safeParse(Object.fromEntries(filters));
  if (!query.success) throw new Response(null, { status: 400 });

  const response = await authenticatedFetch(
    `${apiBase()}/api/repository/${encodeURIComponent(params.repoRef)}/explore/changes?${filters}`,
    session.token,
    { request, signal: request.signal },
  );
  if (!response.ok) throw new Response(null, { status: response.status });
  const page = {
    canClassify,
    query: query.data,
    result: changesResponseSchema.parse(await response.json()),
  };
  return data(page, { headers: { "Cache-Control": "private, no-store" } });
}

export default function Changes({ loaderData }: Route.ComponentProps) {
  const { repository } = useOutletContext<{ repository: RepositoryDetails | null }>();
  if (!repository) throw new Response(null, { status: 404 });
  return <ChangesPage {...loaderData} repository={repository} />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const revalidator = useRevalidator();
  const status = isRouteErrorResponse(error) ? error.status : 500;
  return (
    <div className="space-y-3 text-sm text-gray-300">
      <h1 className="text-2xl font-semibold tracking-tight text-white">Changes</h1>
      {status === 400 ? (
        <p>
          Invalid filters.{" "}
          <Link to="." className="text-blue-400">
            Reset filters
          </Link>
        </p>
      ) : [401, 403, 404].includes(status) ? (
        <p>This repository is unavailable or you don’t have access.</p>
      ) : (
        <p>
          Couldn’t load changes.{" "}
          <button className="text-blue-400" onClick={() => void revalidator.revalidate()}>
            Try again
          </button>
        </p>
      )}
    </div>
  );
}
