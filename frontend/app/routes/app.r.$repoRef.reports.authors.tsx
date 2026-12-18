import { AuthorReportsPage, handle, loadAuthorReportsData, meta } from "../pages/reportsAuthors";
import { requireUserSession } from "../utils/session.server";
import type { Route } from "./+types/app.r.$repoRef.reports.authors";

export { handle, meta };
export { shouldRevalidateReport as shouldRevalidate } from "../utils/useReportFilters";

export async function loader({ request, params, url }: Route.LoaderArgs) {
  const userSession = await requireUserSession(request, url);
  const repoRef = params.repoRef;

  if (!repoRef) {
    throw new Response("Repository not found", { status: 404 });
  }

  return loadAuthorReportsData(request, userSession.token, repoRef);
}

export default function RepoScopedAuthorReports({ loaderData, params }: Route.ComponentProps) {
  if (!params.repoRef) {
    throw new Response("Repository not found", { status: 404 });
  }

  return <AuthorReportsPage loaderData={loaderData} repoRef={params.repoRef} />;
}
