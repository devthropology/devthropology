import { FileTree, useFileTree } from "@pierre/trees/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FileSystemNode, FileSystemTreeResponse } from "../../../shared/models/fileSystemTree";
import { apiBase, authenticatedFetch } from "../config";
import styles from "./fileSystemTree.css?raw";
import { formatCount, healthLabels } from "./fileSystemDisplay";
import {
  collapseDirectory,
  getAncestorPaths,
  readExpansion,
  saveExpansion,
  compactRoot,
} from "./fileSystemTreeState";

const directory = (path: string) => `${path}/`;
const plainPath = (path: string) => path.replace(/\/$/, "");
const treePath = (node: FileSystemNode) =>
  node.type === "folder" ? directory(node.path) : node.path;

function listing(nodes: FileSystemNode[]) {
  return {
    paths: nodes.map(treePath),
    unloadedDirectories: nodes.filter((n) => n.type === "folder").map(treePath),
  };
}

function metrics(node: FileSystemNode) {
  const top = node.top_contributor ?? node.contributors?.[0];
  const owner = top?.gh_login ?? "–";
  const share = top ? `(${top.pct_of_changes.toFixed(1)}%)` : "";
  const parts = [
    { text: node.type === "folder" ? formatCount(node.total_files) : "–" },
    { text: formatCount(node.total_contributors) },
    { text: formatCount(node.total_prs) },
    { text: formatCount(node.total_adds), color: "#4ade80" },
    { text: formatCount(node.total_subs), color: "#f87171" },
    { text: owner },
    { text: share },
  ];
  return {
    parts,
    text: parts.map((p) => p.text).join(" "),
    title: `${node.total_files} files · ${node.total_contributors} contributors · ${node.total_prs} PRs · ${node.total_adds} additions · ${node.total_subs} deletions · ${owner} ${share}`,
  };
}

interface FileSystemBrowserProps {
  repositoryId: string;
  initialTreeData: FileSystemTreeResponse;
  token: string;
  selectedNodePath: string | null;
  onNodeSelect: (path: string | null) => void;
  onSelectedNodeChange: (node: FileSystemNode | null) => void;
  collapseAllVersion: number;
  onInvalidSelectedPath: (path: string) => void;
}

export function FileSystemBrowser({
  initialTreeData,
  repositoryId,
  token,
  selectedNodePath,
  onNodeSelect,
  onSelectedNodeChange,
  onInvalidSelectedPath,
  collapseAllVersion,
}: FileSystemBrowserProps) {
  const [roots] = useState(() => listing(initialTreeData.nodes));
  const previousTree = useRef(initialTreeData);
  const expanded = useRef(new Set<string>());
  const singleFolders = useRef(new Map<string, string>());
  const lastCollapse = useRef(collapseAllVersion);
  const [retry, setRetry] = useState(0);
  const [nodes] = useState(() => new Map(initialTreeData.nodes.map((n) => [n.path, n])));
  const [failed, setFailed] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  // The model retains its first options, but the router callbacks change with the URL.
  const syncingSelection = useRef(false);
  const select = useRef(onNodeSelect);
  useEffect(() => {
    select.current = onNodeSelect;
  }, [onNodeSelect]);
  const { model } = useFileTree({
    ...roots,
    initialExpansion: "closed",
    itemHeight: 36,
    stickyFolders: false,
    search: false,
    labels: { folderLoadError: "Load failed — reopen to retry" },
    sort: (a, b) =>
      Number(b.isDirectory) - Number(a.isDirectory) || a.basename.localeCompare(b.basename),
    unsafeCSS: styles,
    getRowAttributes: (row) => {
      const health = nodes.get(plainPath(row.path))?.health;
      if (!health || health.state === "neutral") return null;
      const label = healthLabels[health.state];
      return {
        "data-health": health.state,
        "data-health-hint": health.reason ? `${label} — ${health.reason}` : label,
      };
    },
    renderRowDecoration: ({ row }) => {
      const node = nodes.get(plainPath(row.path));
      return node ? metrics(node) : null;
    },
    onExpandedChange: (path, open) => {
      if (open) {
        for (const parent of getAncestorPaths(path)) expanded.current.add(directory(parent));
        expanded.current.add(path);
      } else {
        collapseDirectory(expanded.current, compactRoot(path, singleFolders.current));
        model.setExpandedPaths([...expanded.current]);
      }
      saveExpansion(repositoryId, expanded.current);
    },
    onSelectionChange: (paths) => {
      const last = paths.at(-1);
      if (last && !syncingSelection.current) select.current(plainPath(last));
    },
  });

  const load = useCallback(
    async (path: string, signal: AbortSignal) => {
      const url = new URL(`${apiBase()}/api/filesystem/${repositoryId}/tree`);
      url.searchParams.set("parent", plainPath(path));
      url.searchParams.set("contributors", "top");
      url.searchParams.set("levels", String(plainPath(path).split("/").length + 1));
      const response = await authenticatedFetch(url.href, token, { signal });
      if (!response.ok) throw new Error("Failed to fetch children");
      const data: FileSystemTreeResponse = await response.json();
      signal.throwIfAborted();
      for (const node of data.nodes) nodes.set(node.path, node);
      const [child] = data.nodes;
      if (data.nodes.length === 1 && child?.type === "folder") {
        singleFolders.current.set(path, treePath(child));
      } else {
        singleFolders.current.delete(path);
      }
      return listing(data.nodes);
    },
    [repositoryId, token, nodes],
  );

  useEffect(() => {
    expanded.current = readExpansion(repositoryId);
    const restoring = new Set(expanded.current);
    let frame = 0;
    const connection = model.loadOnExpand(async (path, { signal }) => {
      const page = await load(path, signal);
      // Pierre flattens a single directory into its parent, but doesn't open it.
      // Queue that child before the loader commits the listing so one click follows the chain.
      const child = singleFolders.current.get(path);
      if (child && expanded.current.has(path) && !signal.aborted) {
        expanded.current.add(child);
        model.setExpandedPaths([...expanded.current]);
        saveExpansion(repositoryId, expanded.current);
      }
      // Restoring a sibling above a deep link changes its row index after selection.
      if (restoring.delete(path)) {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const selected = model.getSelectedPaths().at(-1);
          if (selected) model.scrollToPath(selected, { offset: "nearest" });
        });
      }
      return page;
    });
    return () => {
      cancelAnimationFrame(frame);
      connection.dispose();
    };
  }, [model, load, repositoryId]);

  useEffect(() => {
    if (lastCollapse.current === collapseAllVersion) return;
    lastCollapse.current = collapseAllVersion;
    expanded.current.clear();
    model.setExpandedPaths([]);
    saveExpansion(repositoryId, expanded.current);
  }, [model, collapseAllVersion, repositoryId]);

  useEffect(() => {
    if (previousTree.current !== initialTreeData) {
      previousTree.current = initialTreeData;
      nodes.clear();
      singleFolders.current.clear();
      for (const node of initialTreeData.nodes) nodes.set(node.path, node);
      const { paths, unloadedDirectories } = listing(initialTreeData.nodes);
      model.resetPaths(paths, { unloadedDirectories });
    }
    setFailed(false);
    // Tree handles select additively; the detail panel has one URL-owned selection.
    function syncSelection(key?: string) {
      syncingSelection.current = true;
      try {
        for (const path of model.getSelectedPaths()) {
          if (path !== key) model.getItem(path)?.deselect();
        }
        if (key) model.getItem(key)?.select();
      } finally {
        syncingSelection.current = false;
      }
    }
    if (!selectedNodePath) {
      syncSelection();
      model.setExpandedPaths([...expanded.current]);
      onSelectedNodeChange(null);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    async function reveal(path: string) {
      const parents = getAncestorPaths(path).map(directory);
      const missing = parents.filter(
        (p) => !model.getItem(p) || model.getDirectoryLoadState(p) !== "loaded",
      );
      if (missing.length) {
        onSelectedNodeChange(null);
        const pages = await Promise.all(missing.map((p) => load(p, signal)));
        if (signal.aborted) return;
        for (const [i, parent] of missing.entries()) {
          if (!model.getItem(parent)) return onInvalidSelectedPath(path);
          model.replaceChildren(parent, pages[i]);
        }
      }
      const node = nodes.get(path);
      if (!node) return onInvalidSelectedPath(path);
      for (const parent of parents) expanded.current.add(parent);
      model.setExpandedPaths([...expanded.current]);
      if (parents.length) saveExpansion(repositoryId, expanded.current);
      // Pierre renders a compact chain under its last directory. Only the row
      // follows that chain; the URL and detail panel keep the requested node.
      let rowPath = treePath(node);
      function selectRow() {
        let child = singleFolders.current.get(rowPath);
        while (child && model.getItem(child)) {
          rowPath = child;
          child = singleFolders.current.get(rowPath);
        }
        syncSelection(rowPath);
        model.scrollToPath(rowPath, { offset: "nearest" });
      }
      selectRow();
      if (node.type === "folder") {
        const unsubscribe = model.onMutation("*", () => {
          if (singleFolders.current.has(rowPath)) selectRow();
        });
        signal.addEventListener("abort", unsubscribe, { once: true });
      }
      onSelectedNodeChange(node);
    }
    void reveal(selectedNodePath).catch(() => {
      if (!signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [
    model,
    nodes,
    load,
    selectedNodePath,
    onInvalidSelectedPath,
    onSelectedNodeChange,
    initialTreeData,
    repositoryId,
    retry,
  ]);

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    let height = el.clientHeight;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (el.clientHeight < height) {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const path = model.getSelectedPaths().at(-1);
          if (path) model.scrollToPath(path, { offset: "nearest" });
        });
      }
      height = el.clientHeight;
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [model]);

  return (
    <div
      ref={viewport}
      className="h-full min-h-0"
      onClickCapture={(event) => {
        // Pierre normally expands AND selects a folder. Keep the two actions independent.
        const route = event.nativeEvent.composedPath();
        const row = route.find(
          (el): el is HTMLElement => el instanceof HTMLElement && !!el.dataset.itemPath,
        );
        const path = row?.dataset.itemPath;
        if (!path) return;
        event.stopPropagation();
        const item = model.getItem(path);
        if (!item) return;
        const clickedIcon = route.some(
          (el) => el instanceof HTMLElement && el.dataset.itemSection === "icon",
        );
        if (clickedIcon && "toggle" in item) {
          item.toggle();
          return;
        }
        onNodeSelect(item.isSelected() ? null : plainPath(path));
      }}
    >
      {failed && (
        <div
          role="alert"
          className="absolute inset-x-2 top-2 z-10 flex items-center gap-3 rounded bg-gray-800 p-3 text-sm"
        >
          Could not load the selected path.
          <button type="button" className="text-blue-400" onClick={() => setRetry((n) => n + 1)}>
            Retry
          </button>
          <button type="button" className="text-gray-300" onClick={() => onNodeSelect(null)}>
            Dismiss
          </button>
        </div>
      )}
      <FileTree model={model} className="h-full w-full" />
    </div>
  );
}
