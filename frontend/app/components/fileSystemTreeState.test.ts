import { afterEach, describe, expect, it } from "vitest";
import { getFilesystemStorageKey, TTL_HOURS } from "../utils/storageKeys";
import {
  collapseDirectory,
  compactRoot,
  getAncestorPaths,
  readExpansion,
  saveExpansion,
} from "./fileSystemTreeState";

describe("fileSystemTreeState", () => {
  afterEach(() => sessionStorage.clear());

  it("returns ancestor paths for a nested path", () => {
    expect(getAncestorPaths("folderA/subFolderA/subFolderB/util.ts")).toEqual([
      "folderA",
      "folderA/subFolderA",
      "folderA/subFolderA/subFolderB",
    ]);
  });

  it("collapses a whole flattened chain without affecting siblings or the branching parent", () => {
    const root = compactRoot(
      "src/a/b/c/",
      new Map([
        ["src/a/", "src/a/b/"],
        ["src/a/b/", "src/a/b/c/"],
      ]),
    );
    const expanded = new Set([
      "src/",
      "src/a/",
      "src/a/b/",
      "src/a/b/c/",
      "src/a/b/c/d/",
      "src/abc/",
    ]);
    collapseDirectory(expanded, root);
    expect([...expanded]).toEqual(["src/", "src/abc/"]);
  });

  it("persists slashless paths per repository and clears the snapshot after collapse all", () => {
    const expanded = new Set(["db/", "db/migrations/"]);
    saveExpansion("repo", expanded);
    expect(
      JSON.parse(sessionStorage.getItem(getFilesystemStorageKey("repo"))!).expandedPaths,
    ).toEqual(["db", "db/migrations"]);
    expect(readExpansion("repo")).toEqual(expanded);
    expect(readExpansion("other").size).toBe(0);
    saveExpansion("repo", new Set());
    expect(sessionStorage.getItem(getFilesystemStorageKey("repo"))).toBeNull();
  });

  it("ignores invalid and expired session data", () => {
    const key = getFilesystemStorageKey("repo");
    sessionStorage.setItem(key, "{");
    expect(readExpansion("repo").size).toBe(0);
    sessionStorage.setItem(
      key,
      JSON.stringify({
        expandedPaths: ["src"],
        timestamp: Date.now() - TTL_HOURS * 3600000,
      }),
    );
    expect(readExpansion("repo").size).toBe(0);
    expect(sessionStorage.getItem(key)).toBeNull();
  });
});
