import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, type LoaderFunction } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { changesQuerySchema, type ChangeDetail as Detail } from "../../../../shared/models/changes";
import { ChangesPage } from "../../pages/changes";
import { ChangeDetail } from "./ChangeDetail";

vi.mock("../PierreFileIcon", () => ({ PierreFileIcon: () => null }));
vi.mock("../ui/EnhancedDateRangePicker", () => ({ EnhancedDateRangePicker: () => null }));

const detail: Detail = {
  number: 12,
  title: "Fix retries",
  author: "alice",
  labels: ["bug"],
  commits: 2,
  rounds: 0,
  description: "**Retries** now preserve the request ID.",
  created: "2026-04-10T10:00:00Z",
  merged: "2026-04-10T12:15:00Z",
  sourceBranch: "fix/retries",
  targetBranch: "main",
  firstReview: "2026-04-10T10:30:00Z",
  effectiveApproval: null,
  reviewers: [],
  additions: 6,
  deletions: 4,
  files: 2,
  fileStatus: "complete",
  changedFiles: [
    {
      path: "src/retry.ts",
      previousPath: null,
      category: "production",
      status: "modified",
      additions: 4,
      deletions: 4,
    },
    {
      path: "src/retry.test.ts",
      previousPath: null,
      category: "test",
      status: "added",
      additions: 2,
      deletions: 0,
    },
  ],
};

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("computes file shares from additions plus deletions and distinguishes missing timing from zero", () => {
  render(<ChangeDetail detail={detail} />);
  const production = screen.getByRole("button", { name: /Production/ });
  expect(within(production).getByText("80%")).toBeTruthy();
  expect(screen.queryByText("src/retry.ts")).toBeNull();
  fireEvent.click(production);
  expect(screen.getByText("src/retry.ts")).toBeTruthy();
  expect(screen.queryByText("src/retry.test.ts")).toBeNull();
  expect(screen.getByText("30m")).toBeTruthy();
  expect(screen.getByText("0 review rounds")).toBeTruthy();
  expect(screen.getByText("—")).toBeTruthy();
});

it("reports missing files without implying there were zero changes", () => {
  render(<ChangeDetail detail={{ ...detail, changedFiles: [], fileStatus: "partial" }} />);
  expect(screen.getByText(/Showing 0 of 2 files/)).toBeTruthy();
  expect(screen.queryByText("No files changed.")).toBeNull();
  expect(screen.queryByText(/%$/)).toBeNull();
});

it("renders Markdown without embedding remote images, raw HTML or unsafe links", () => {
  render(
    <ChangeDetail
      detail={{
        ...detail,
        description:
          '**Summary**\n\n[Issue](https://example.org/issue) ![preview](https://example.org/pixel) [unsafe](javascript:alert(1))\n\n<iframe src="https://example.org/embed"></iframe>',
      }}
    />,
  );
  const article = screen.getByRole("article");
  expect(within(article).getByText("Summary").tagName).toBe("STRONG");
  expect(within(article).getAllByRole("link")).toHaveLength(1);
  expect(within(article).getByRole("link", { name: "Issue" }).getAttribute("href")).toBe(
    "https://example.org/issue",
  );
  expect(article.querySelector("img, iframe")).toBeNull();
});

function setup(loader: LoaderFunction, search = "", canClassify = false) {
  const query = changesQuerySchema.parse({
    table: new URLSearchParams(search.slice(1)).get("table") ?? "overview",
    startDate: "2026-04-01",
    endDate: "2026-04-30",
    users: "alice",
    sort: "lines",
  });
  const result = {
    authors: ["alice"],
    teams: [],
    total: 2,
    previousNumber: null,
    nextNumber: null,
    coverage: { total: 2, classified: 1 },
    rows: [
      {
        ...detail,
        classification: {
          purpose: "maintenance" as const,
          runtimeEffect: "behavior_change" as const,
          complexity: "some_judgment" as const,
          testChanges: "limited" as const,
          characteristics: ["performance" as const],
          changes: [{ relation: "separate" as const, effect: "behavior_change" as const }],
        },
      },
      { ...detail, number: 7, title: "Update docs", classification: "unclassified" as const },
    ],
  };
  const base = "/app/r/abcd/explore/changes?users=alice&sort=lines";
  const router = createMemoryRouter(
    [
      {
        path: "/app/r/:repoRef/explore/changes",
        element: (
          <ChangesPage
            canClassify={canClassify}
            query={query}
            result={result}
            repository={{ id: "abcd", org: "example", name: "demo" }}
          />
        ),
      },
      { path: "/app/api/repository/:repoRef/changes/:number", loader },
    ],
    { initialEntries: [base + search] },
  );
  render(<RouterProvider router={router} />);
  return () => new URLSearchParams(router.state.location.search);
}

it("opens from the list, navigates in filtered order and dismisses without dropping the filters", async () => {
  const params = setup(({ params }) => ({
    detail: { ...detail, number: Number(params.number), title: `Details for ${params.number}` },
  }));
  expect(screen.queryByRole("group", { name: "Changes table" })).toBeNull();
  expect(screen.queryByText("Performance · Mixed")).toBeNull();
  expect(screen.getByRole("link", { name: "Open #12 on GitHub" }).getAttribute("href")).toBe(
    "https://github.com/example/demo/pull/12",
  );
  fireEvent.click(screen.getByRole("button", { name: "Fix retries" }));
  const dialog = await screen.findByRole("dialog");
  await within(dialog).findByRole("heading", { name: "Details for 12" });
  expect(params().get("pr")).toBe("12");
  expect(within(dialog).queryByRole("button", { name: "Classifier input" })).toBeNull();
  fireEvent.keyDown(dialog, { key: "ArrowDown" });
  await within(dialog).findByRole("heading", { name: "Details for 7" });
  expect(within(dialog).queryByText("Details for 12")).toBeNull();
  expect(params().get("pr")).toBe("7");
  fireEvent.keyDown(dialog, { key: "Escape" });
  await screen.findByRole("button", { name: "Fix retries" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(Object.fromEntries(params())).toEqual({ users: "alice", sort: "lines" });
});

it("shows coverage, opens classification and keeps the table when closing the drawer", async () => {
  const params = setup(() => ({ error: "Run unavailable" }), "&table=classification", true);
  expect(screen.getByText("1 of 2 classified · v1")).toBeTruthy();
  expect(screen.getByText("Performance · Mixed")).toBeTruthy();
  expect(within(screen.getByRole("table")).getByText("Not classified")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Fix retries" }));
  const dialog = await screen.findByRole("dialog");
  await within(dialog).findByRole("alert");
  expect(params().get("view")).toBe("classification");
  fireEvent.keyDown(dialog, { key: "Escape" });
  await screen.findByRole("button", { name: "Fix retries" });
  expect(Object.fromEntries(params())).toEqual({
    users: "alice",
    sort: "lines",
    table: "classification",
  });
});

it("loads patches only on demand and keeps the preview when stepping through PRs", async () => {
  const requests: string[] = [];
  const params = setup(
    ({ request, params }) => {
      const url = new URL(request.url);
      requests.push(url.pathname + url.search);
      if (!url.searchParams.has("view")) return { detail };
      return {
        evidence: {
          ...detail,
          title: `Evidence for ${params.number}`,
          patchBytes: 6,
          patchLimit: 200000,
          patchStatus: "partial",
          descriptionTruncated: false,
          changedFiles: [
            { ...detail.changedFiles[0], selection: "included", patch: "+retry" },
            { ...detail.changedFiles[1], selection: "missing", patch: null },
          ],
        },
      };
    },
    "&pr=12",
    true,
  );
  const dialog = await screen.findByRole("dialog");
  await within(dialog).findByRole("heading", { name: detail.title });
  expect(requests).toEqual(["/app/api/repository/abcd/changes/12"]);
  fireEvent.click(within(dialog).getByRole("button", { name: "Classifier input" }));
  await within(dialog).findByRole("heading", { name: "Evidence for 12" });
  expect(within(dialog).getByText("No stored patch")).toBeTruthy();
  expect(within(dialog).queryByText("+retry")).toBeNull();
  fireEvent.click(within(dialog).getByText("src/retry.ts"));
  await within(dialog).findByText("+retry");
  fireEvent.keyDown(dialog, { key: "ArrowDown" });
  await within(dialog).findByRole("heading", { name: "Evidence for 7" });
  expect(params().get("view")).toBe("evidence");
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(Object.fromEntries(params())).toEqual({ users: "alice", sort: "lines" });
});

it("handles a failed deep link in the panel and lets the reader retry", async () => {
  let failed = true;
  setup(() => (failed ? { error: "Couldn’t load pull request." } : { detail }), "&pr=12");
  const dialog = await screen.findByRole("dialog");
  await within(dialog).findByRole("alert");
  failed = false;
  fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
  await within(dialog).findByRole("heading", { name: "Fix retries" });
});
