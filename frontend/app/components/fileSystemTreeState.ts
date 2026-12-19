import { getFilesystemStorageKey, TTL_HOURS } from "../utils/storageKeys";

export function getAncestorPaths(path: string) {
  const parts = path.split("/").filter(Boolean);
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join("/"));
}

// Pierre uses trailing slashes for directories; keep the previous session format on disk.
export function readExpansion(repositoryId: string): Set<string> {
  try {
    const key = getFilesystemStorageKey(repositoryId);
    const raw = sessionStorage.getItem(key);
    if (!raw) return new Set();
    const { expandedPaths, timestamp } = JSON.parse(raw);
    if (Date.now() - timestamp < TTL_HOURS * 3600000 && Array.isArray(expandedPaths)) {
      return new Set(
        expandedPaths.filter((path) => typeof path === "string" && path).map((path) => path + "/"),
      );
    }
    sessionStorage.removeItem(key);
  } catch {
    // Blocked storage or a malformed snapshot must not prevent browsing.
  }
  return new Set();
}

export function saveExpansion(repositoryId: string, paths: Set<string>) {
  try {
    const key = getFilesystemStorageKey(repositoryId);
    if (!paths.size) return sessionStorage.removeItem(key);
    const expandedPaths = Array.from(paths, (path) => path.slice(0, -1));
    sessionStorage.setItem(key, JSON.stringify({ expandedPaths, timestamp: Date.now() }));
  } catch {
    // Persistence is optional.
  }
}

// A flattened row toggles the last directory, but collapsing it must also
// forget its single-child ancestors so restoring the tree won't reopen it.
export function compactRoot(path: string, singleFolders: ReadonlyMap<string, string>) {
  let root = path;
  for (const parent of getAncestorPaths(path).reverse()) {
    if (singleFolders.get(parent + "/") !== root) break;
    root = parent + "/";
  }
  return root;
}

export function collapseDirectory(paths: Set<string>, path: string) {
  for (const entry of paths) {
    if (entry.startsWith(path)) paths.delete(entry);
  }
}
