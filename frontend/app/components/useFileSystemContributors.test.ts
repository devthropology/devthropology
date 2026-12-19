import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { FileSystemTreeResponse } from "../../../shared/models/fileSystemTree";
import { authenticatedFetch } from "../config";
import { useFileSystemContributors } from "./useFileSystemContributors";

vi.mock("../config", () => ({ apiBase: () => "http://localhost", authenticatedFetch: vi.fn() }));
const fetchRows = vi.mocked(authenticatedFetch);
const tree: FileSystemTreeResponse = {
  parent_path: "",
  requested_levels: [1],
  nodes: [
    {
      path: "src",
      name: "src",
      type: "folder",
      parent_path: null,
      level: 1,
      total_files: 1,
      total_changes: 1,
      total_adds: 1,
      total_subs: 0,
      total_prs: 1,
      total_contributors: 1,
      first_seen: "",
      last_updated: "",
    },
  ],
};

afterEach(() => {
  cleanup();
  fetchRows.mockReset();
});

it("loads only the selected path and retains rows until the tree is refreshed", async () => {
  const rows = [{ gh_login: "first" }];
  fetchRows.mockResolvedValueOnce(Response.json(rows)).mockResolvedValueOnce(Response.json([]));
  const { result, rerender } = renderHook(
    ({ path, listing }: { path: string | null; listing: FileSystemTreeResponse }) =>
      useFileSystemContributors("repo", "token", listing, path),
    { initialProps: { path: null as string | null, listing: tree } },
  );
  expect(fetchRows).not.toHaveBeenCalled();
  const path = "src/a+b.ts";
  rerender({ path, listing: tree });
  await waitFor(() => expect(result.current.contributors).toEqual(rows));
  expect(new URL(fetchRows.mock.calls[0][0]).searchParams.get("path")).toBe(path);
  rerender({ path: null, listing: tree });
  rerender({ path, listing: tree });
  expect(result.current.contributors).toEqual(rows);
  expect(fetchRows).toHaveBeenCalledTimes(1);
  rerender({ path, listing: { ...tree } });
  expect(result.current.contributors).toBeUndefined();
  await waitFor(() => expect(result.current.contributors).toEqual([]));
});

it("aborts stale selections and allows retry without caching the failure", async () => {
  let resolve!: (response: Response) => void;
  fetchRows
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json([]));
  const { result, rerender } = renderHook(
    (path: string) => useFileSystemContributors("repo", "token", tree, path),
    { initialProps: "src" },
  );
  rerender("other");
  expect(fetchRows.mock.calls[0][2]?.signal?.aborted).toBe(true);
  await waitFor(() => expect(result.current.retry).toBeDefined());
  await act(async () => resolve(Response.json([{ gh_login: "late" }])));
  expect(result.current.contributors).toBeUndefined();
  act(() => result.current.retry?.());
  await waitFor(() => expect(result.current.contributors).toEqual([]));
  expect(result.current.retry).toBeUndefined();
});
