import { useEffect, useState } from "react";
import type {
  FileSystemContributor,
  FileSystemTreeResponse,
} from "../../../shared/models/fileSystemTree";
import { apiBase, authenticatedFetch } from "../config";

export function useFileSystemContributors(
  repositoryId: string,
  token: string,
  tree: FileSystemTreeResponse | null,
  path: string | null,
) {
  // Retain successful lookups only for the lifetime of this repository's listing.
  const [cache, setCache] = useState<{
    tree: FileSystemTreeResponse | null;
    rows: Map<string, FileSystemContributor[]>;
  }>();
  const contributors = path && cache?.tree === tree ? cache.rows.get(path) : undefined;
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Start from the URL, not the selected node: deep links can load ancestors in parallel.
  useEffect(() => {
    setFailedPath(null);
    if (!path || !tree?.nodes.length || contributors) return;
    const controller = new AbortController();
    const { signal } = controller;
    const url = new URL(`${apiBase()}/api/filesystem/${repositoryId}/contributors`);
    url.searchParams.set("path", path);
    const load = async () => {
      const response = await authenticatedFetch(url.href, token, { signal, retryCount: 1 });
      if (!response.ok) throw new Error("Failed to fetch contributors");
      const rows: FileSystemContributor[] = await response.json();
      if (!signal.aborted) {
        setCache((previous) => ({
          tree,
          rows: new Map(previous?.tree === tree ? previous.rows : undefined).set(path, rows),
        }));
      }
    };
    void load().catch(() => {
      if (!signal.aborted) setFailedPath(path);
    });
    return () => controller.abort();
  }, [repositoryId, token, tree, path, contributors, attempt]);

  return {
    contributors,
    retry: path && failedPath === path ? () => setAttempt((n) => n + 1) : undefined,
  };
}
