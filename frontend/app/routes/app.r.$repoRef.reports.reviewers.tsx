import {
  ReviewerReportsPage,
  handle,
  loadReviewerReportsData,
  meta,
} from "../pages/reportsReviewers";
import { requireUserSession } from "../utils/session.server";
import type { Route } from "./+types/app.r.$repoRef.reports.reviewers";

export { handle, meta };
export { shouldRevalidateReport as shouldRevalidate } from "../utils/useReportFilters";

export async function loader({ request, params, url }: Route.LoaderArgs) {
  const userSession = await requireUserSession(request, url);
  const repoRef = params.repoRef;

  if (!repoRef) {
    throw new Response("Repository not found", { status: 404 });
  }

  return loadReviewerReportsData(request, userSession.token, repoRef);
}

export default function RepoScopedReviewerReports({ loaderData, params }: Route.ComponentProps) {
  if (!params.repoRef) {
    throw new Response("Repository not found", { status: 404 });
  }

  return <ReviewerReportsPage loaderData={loaderData} repoRef={params.repoRef} />;
}
