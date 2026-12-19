import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthorStatsSchema } from "../../../shared/models/authorStats";
import { ReviewerStatsSchema } from "../../../shared/models/reviewerStats";
import { TeamSchema } from "../../../shared/models/team";
import { AuthorReportsPage, loadAuthorReportsData } from "../pages/reportsAuthors";
import { ReviewerReportsPage, loadReviewerReportsData } from "../pages/reportsReviewers";
import { shouldRevalidateReport } from "../utils/useReportFilters";

const fetchReport = vi.hoisted(() => vi.fn<(url: string) => Promise<Response>>());
vi.mock("../config", () => ({
  apiBase: () => "http://backend.test",
  authenticatedFetch: fetchReport,
}));

// Focus these regression tests on page-owned URL/team behavior, not calendar rendering.
vi.mock("../components/ui/EnhancedDateRangePicker", () => ({
  EnhancedDateRangePicker: () => <div>Date range</div>,
}));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const metric = { value: 3, category: "high" };
const authorData = {
  authors: [
    AuthorStatsSchema.parse({
      ...Object.fromEntries(Object.keys(AuthorStatsSchema.shape).map((key) => [key, metric])),
      author: "alice",
      top_touched_package: "src",
    }),
  ],
  thresholds: [],
};
const reviewerData = {
  reviewers: [
    ReviewerStatsSchema.parse({
      ...Object.fromEntries(Object.keys(ReviewerStatsSchema.shape).map((key) => [key, metric])),
      reviewer: "alice",
      most_interacted_author: "bob",
      most_interacted_author_by_comments: "bob",
    }),
  ],
  thresholds: [],
};
const shared = {
  repositoryId: "6khJ",
  users: ["alice"],
  selectedTeamMembers: ["alice"],
  teams: [
    TeamSchema.parse({
      teamId: 1,
      repositoryId: 1,
      name: "Core",
      slug: "core",
      sourceType: "manual",
      ghTeamId: null,
      ghOrgLogin: null,
      memberCount: 1,
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
    }),
  ],
};

for (const report of ["authors", "reviewers"] as const) {
  it(`single-repo ${report}: a filtered deep link loads only one repository-wide report`, async () => {
    fetchReport.mockReset().mockImplementation(async (url) => {
      if (url.includes(`/${report}?`)) {
        return Response.json(report === "authors" ? authorData : reviewerData);
      }
      return Response.json([]);
    });
    const request = new Request(`http://localhost/app/r/6khJ/reports/${report}?users=alice`);
    const load = report === "authors" ? loadAuthorReportsData : loadReviewerReportsData;
    const data = await load(request, "test-token", "6khJ");
    await data.stats;

    const requests = fetchReport.mock.calls
      .map(([url]) => new URL(url))
      .filter((url) => url.pathname.endsWith(`/${report}`));
    expect(requests).toHaveLength(1);
    expect(requests[0].searchParams.has("users")).toBe(false);
  });

  it(`single-repo ${report}: shared controls retain URL filtering and team mutual exclusion`, async () => {
    const path = `/app/r/6khJ/reports/${report}`;
    const authorLoaderData = {
      ...shared,
      stats: Promise.resolve({
        ...authorData,
        authors: [...authorData.authors, { ...authorData.authors[0], author: "charlie" }],
      }),
    };
    const reviewerLoaderData = {
      ...shared,
      stats: Promise.resolve({
        ...reviewerData,
        reviewers: [
          ...reviewerData.reviewers,
          { ...reviewerData.reviewers[0], reviewer: "charlie" },
        ],
      }),
    };
    const loader = vi.fn(() => null);
    const router = createMemoryRouter(
      [
        {
          path,
          loader,
          shouldRevalidate: shouldRevalidateReport,
          Component: () =>
            report === "authors" ? (
              <AuthorReportsPage loaderData={authorLoaderData} repoRef="6khJ" />
            ) : (
              <ReviewerReportsPage loaderData={reviewerLoaderData} repoRef="6khJ" />
            ),
        },
      ],
      {
        initialEntries: [`${path}?startDate=2026-01-01&endDate=2026-02-01`],
      },
    );
    await act(async () => {
      render(<RouterProvider router={router} />);
    });
    const charlie = () => screen.queryByRole("link", { name: "charlie" });
    // Avoid computing accessible names for every sortable column button in the table.
    const filterButton = (label: string) =>
      screen.getByLabelText<HTMLButtonElement>(`Filter ${label}`, { selector: "button" });
    expect(charlie()).toBeTruthy();
    fireEvent.click(filterButton(report));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("option", { name: "alice" }));
    await waitFor(() => {
      expect(router.state.location.search).toContain("users=alice");
      expect(charlie()).toBeNull();
    });
    expect(screen.getByRole("link", { name: "alice" })).toBeTruthy();
    expect(filterButton("teams").disabled).toBe(true);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Clear all" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => {
      expect(router.state.location.search).not.toContain("users=");
      expect(charlie()).toBeTruthy();
    });
    expect(loader).toHaveBeenCalledTimes(1);

    vi.useFakeTimers();
    fireEvent.click(filterButton("teams"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("option", { name: /Core/ }));
    expect(filterButton(report).disabled).toBe(true);
    expect(loader).toHaveBeenCalledTimes(1);
    // Advance the team membership debounce without waiting on wall-clock time.
    await act(() => vi.advanceTimersByTimeAsync(800));
    expect(router.state.location.search).toContain("teams=core");
    expect(screen.getByRole("link", { name: "alice" })).toBeTruthy();
    expect(charlie()).toBeNull();
    expect(loader).toHaveBeenCalledTimes(2);
    const toggle = screen.getByRole("switch", { name: "Show Tiers" });
    expect((toggle as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await act(() => router.navigate(`${path}?startDate=2025-01-01&endDate=2026-02-01&teams=core`));
    expect(loader).toHaveBeenCalledTimes(3);
    router.dispose();
  });
}
