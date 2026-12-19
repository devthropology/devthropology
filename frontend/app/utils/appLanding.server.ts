import { fetchRepositoriesWithRetry } from "./repositoryRequests";
import { buildRepoScopedPath } from "./repositoryRoutes";
import { chooseBestRepository } from "./repositorySelection";
import { getRepositoryIdFromCookie } from "./session.server";

export async function getAppLandingPath(request: Request, token: string, search = "") {
  const repositories = await fetchRepositoriesWithRetry(token, { request });
  const selected = chooseBestRepository(repositories, getRepositoryIdFromCookie(request));
  return selected ? `${buildRepoScopedPath(selected.id)}${search}` : "/app/settings";
}
