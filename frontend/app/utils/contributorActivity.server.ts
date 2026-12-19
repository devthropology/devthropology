import { data, type LoaderFunctionArgs } from "react-router";
import type { z } from "zod";
import { apiBase, authenticatedFetch } from "../config";
import { getRepositoryIdFromCookie, requireUserSession } from "./session.server";

export async function loadActivityPage<T>(
  { params, request, url }: LoaderFunctionArgs,
  kind: "pulls" | "reviews",
  schema: z.ZodType<T>,
) {
  const session = await requireUserSession(request, url);
  const repositoryId = url.searchParams.get("repositoryId") ?? getRepositoryIdFromCookie(request);
  if (!repositoryId || !params.userName) {
    throw new Response("Missing repository or contributor", { status: 400 });
  }

  const query = new URLSearchParams({
    limit: url.searchParams.get("limit") || "25",
    offset: url.searchParams.get("offset") || "0",
  });
  const path = `repository/${encodeURIComponent(repositoryId)}/users/${encodeURIComponent(params.userName)}`;
  // Keep the profile and already loaded pages available if this page fails.
  try {
    const response = await authenticatedFetch(
      `${apiBase()}/api/${path}/stats/${kind}?${query}`,
      session.token,
      { request, signal: request.signal },
    );
    if (!response.ok) return data(null, { status: response.status });
    return { ...schema.parse(await response.json()), offset: Number(query.get("offset")) };
  } catch (error) {
    if (request.signal.aborted) throw error;
    console.error(`Unable to load contributor ${kind}`, error);
    return data(null, { status: 502 });
  }
}
