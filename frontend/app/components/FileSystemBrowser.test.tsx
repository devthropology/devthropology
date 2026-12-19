import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { FileTree as TreeModel } from "@pierre/trees";
import type { FileTreeProps } from "@pierre/trees/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FileSystemNode } from "../../../shared/models/fileSystemTree";
import { authenticatedFetch } from "../config";
import { FileSystemBrowser } from "./FileSystemBrowser";
import { saveExpansion } from "./fileSystemTreeState";

// Exercise Pierre's real selection, flattening and lazy loading without mounting
// the virtualized viewport (jsdom has no layout).
let model: TreeModel;
vi.mock("@pierre/trees/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@pierre/trees/react")>()),
  FileTree: (props: FileTreeProps) => {
    model = props.model;
    return null;
  },
}));
vi.mock("../config", () => ({ apiBase: () => "http://localhost", authenticatedFetch: vi.fn() }));

function node(path: string, type: FileSystemNode["type"] = "folder"): FileSystemNode {
  const parts = path.split("/");
  return {
    name: parts.at(-1)!,
    path,
    type,
    level: parts.length,
    parent_path: parts.slice(0, -1).join("/") || null,
    total_files: 1,
    total_adds: 0,
    total_subs: 0,
    total_changes: 0,
    total_prs: 0,
    total_contributors: 0,
    first_seen: "",
    last_updated: "",
  };
}

const db = node("db");
const migrations = node("db/migrations");
const file = node("db/migrations/init.sql", "file");
const fetchPage = vi.mocked(authenticatedFetch);
function setup(path: string | null) {
  const props = {
    repositoryId: "repo",
    token: "",
    collapseAllVersion: 0,
    initialTreeData: { parent_path: "", requested_levels: [1], nodes: [db, node("other")] },
    onNodeSelect: vi.fn(),
    onSelectedNodeChange: vi.fn(),
    onInvalidSelectedPath: vi.fn(),
  };
  const view = (selected: string | null) => (
    <FileSystemBrowser {...props} selectedNodePath={selected} />
  );
  const { rerender } = render(view(path));
  return { ...props, navigate: (next: string) => rerender(view(next)) };
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  fetchPage.mockReset();
  fetchPage.mockResolvedValueOnce(Response.json({ nodes: [migrations] }));
  fetchPage.mockResolvedValueOnce(Response.json({ nodes: [file] }));
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

it("follows a lazy compact row while retaining the requested folder's details", async () => {
  const { onNodeSelect, onSelectedNodeChange, navigate } = setup("db");
  const folder = model.getItem("db/");
  if (!folder || !("expand" in folder)) throw new Error("Missing db folder");
  folder.expand();
  await waitFor(() => expect(model.getItem(file.path)).not.toBeNull());
  expect(model.getSelectedPaths()).toEqual(["db/migrations/"]);
  expect(model.getFocusedPath()).toBe("db/migrations/");
  expect(onSelectedNodeChange).toHaveBeenLastCalledWith(db);
  expect(onNodeSelect).not.toHaveBeenCalled();

  navigate("other");
  navigate("db");
  expect(model.getSelectedPaths()).toEqual(["db/migrations/"]);
  expect(onSelectedNodeChange).toHaveBeenLastCalledWith(db);
  expect(fetchPage).toHaveBeenCalledTimes(2);
});

it("restores a compact chain and forgets the entire chain on collapse", async () => {
  saveExpansion("repo", new Set(["db/", "db/migrations/"]));
  setup("db");
  await waitFor(() => expect(model.getItem(file.path)).not.toBeNull());
  const folder = model.getItem("db/migrations/");
  if (!folder || !("collapse" in folder)) throw new Error("Missing migrations folder");
  folder.collapse();
  expect(model.getExpandedPaths()).toEqual([]);
  expect(sessionStorage.getItem("fs-expanded-repo")).toBeNull();
});

it("retries a failed reveal without treating the selected path as missing", async () => {
  fetchPage
    .mockReset()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ nodes: [migrations] }));
  const { onInvalidSelectedPath, onSelectedNodeChange } = setup(migrations.path);
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  await waitFor(() => expect(onSelectedNodeChange).toHaveBeenLastCalledWith(migrations));
  expect(onInvalidSelectedPath).not.toHaveBeenCalled();
});

it("ignores a late reveal after navigation to a different node", async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  fetchPage.mockReset().mockReturnValueOnce(pending);
  const { navigate, onSelectedNodeChange } = setup(migrations.path);
  navigate("other");
  await act(async () => {
    finish(Response.json({ nodes: [migrations] }));
    await pending;
  });
  expect(onSelectedNodeChange).toHaveBeenLastCalledWith(expect.objectContaining({ path: "other" }));
  expect(model.getSelectedPaths()).toEqual(["other/"]);
});
