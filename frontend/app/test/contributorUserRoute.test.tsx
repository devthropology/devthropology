import { act, fireEvent, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router";
import { loader as loadPulls } from "../routes/app.api.users.$userName.stats.pulls";
import { loader as loadReviews } from "../routes/app.api.users.$userName.stats.reviews";
import type { UserMonthlyMetrics } from "../../../shared/models";

const { authenticatedFetchMock } = vi.hoisted(() => ({
  authenticatedFetchMock:
    vi.fn<(url: string, token: string, options?: unknown) => Promise<Response>>(),
}));

vi.mock("../config", () => ({
  apiBase: () => "http://backend.test",
  authenticatedFetch: authenticatedFetchMock,
}));

vi.mock("../utils/session.server", () => ({
  requireUserSession: vi.fn(async () => ({ token: "test-token" })),
  getRepositoryIdFromCookie: vi.fn(() => 1),
}));

vi.mock("../components/ui/button", () => ({
  Button: ({ children, ...props }: ComponentPropsWithoutRef<"button">) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
}));

vi.mock("../components/ui/data-table", () => ({
  DataTable: ({ data, onScrollNearEnd }: { data: unknown[]; onScrollNearEnd?: () => void }) => (
    <>
      <div data-testid="data-table">{data.length}</div>
      {onScrollNearEnd && <button onClick={onScrollNearEnd}>More</button>}
    </>
  ),
}));

vi.mock("../components/user-stats/columns", () => ({
  createColumns: () => [],
}));

vi.mock("../components/user-issue-reviews/columns", () => ({
  createColumns: () => [],
}));

vi.mock("../components/user-stats/UserMonthlyMetricsChart", () => ({
  UserMonthlyMetricsChart: ({
    data,
    selectedMetric,
  }: {
    data: UserMonthlyMetrics | null;
    selectedMetric: string;
  }) => (
    <div>
      {data
        ? selectedMetric +
          ": " +
          (selectedMetric === "prs_reviewed" ? data.prsReviewed[0] : data.prsMerged[0])
        : "Loading chart"}
    </div>
  ),
}));

vi.mock("lucide-react", () => ({
  ArrowLeft: () => <span aria-hidden="true">left</span>,
}));

import {
  ContributorDetailsRoute as UserDetailsRoute,
  ContributorDetailErrorBoundary,
  loadContributorDetailData,
} from "../pages/contributorDetails";

async function loader({
  params,
  request,
}: {
  params: { userName?: string; repoRef?: string };
  request: Request;
}) {
  return loadContributorDetailData(
    request,
    "test-token",
    params.repoRef!,
    params.userName ?? "unknown",
  );
}

function TestUserDetailsRoute() {
  return <UserDetailsRoute backPath="/app/r/testRepo/explore/contributors" />;
}

function TestErrorBoundary() {
  return <ContributorDetailErrorBoundary backPath="/app/r/testRepo/explore/contributors" />;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

beforeEach(() => {
  authenticatedFetchMock.mockImplementation(async (url) => {
    throw new Error(`Unhandled fetch: ${url}`);
  });
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderContributorRoute(userName: string) {
  const router = createMemoryRouter(
    [
      {
        path: "/app/r/:repoRef/explore/contributors/:userName",
        loader,
        Component: TestUserDetailsRoute,
        ErrorBoundary: TestErrorBoundary,
      },
      { path: "/app/api/users/:userName/stats/pulls", loader: loadPulls },
      { path: "/app/api/users/:userName/stats/reviews", loader: loadReviews },
    ],
    {
      initialEntries: [`/app/r/1/explore/contributors/${userName}`],
    },
  );

  render(<RouterProvider router={router} />);
  return router;
}

function createInactiveUserStats() {
  return {
    issue_count: 0,
    pull_request_count: 0,
    merged_pull_count: 0,
    open_pull_count: 0,
    repo_owner: "acme",
    repo_name: "widgets",
    first_seen_timestamp: null,
    last_seen_timestamp: null,
    user_position: 0,
    total_unique_users: 0,
  };
}

const profile = {
  login: "quiet-user",
  name: "Quiet User",
  avatar_url: "https://example.com/avatar.png",
  company: null,
  location: null,
  created_at: "2024-01-15T00:00:00.000Z",
  html_url: "https://github.com/quiet-user",
};
const activeStats = { ...createInactiveUserStats(), pull_request_count: 30 };
function pendingResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const zero = { value: 0, rank: null, rankOutOf: null };
const periods = { "1mo": zero, "3mo": zero, "1yr": zero, all: zero };
const metrics = {
  metrics: {
    prs_merged: periods,
    lines_modified: periods,
    prs_reviewed: { ...periods, all: { value: 3, rank: 2, rankOutOf: 5 } },
    pr_comments_added: periods,
  },
};
const monthly = {
  months: ["2026-01"],
  prsMerged: [0],
  linesModified: [0],
  prsReviewed: [3],
  prCommentsAdded: [1],
};
function pulls(count: number, offset = 0) {
  return {
    repoOwner: "acme",
    repoName: "widgets",
    recentPulls: Array.from({ length: count }, (_, i) => ({
      issueId: offset + i + 1,
      title: "Change",
      status: "open",
      createdAt: "2026-01-01",
      closedAt: null,
    })),
  };
}
const reviews = {
  repoOwner: "acme",
  repoName: "widgets",
  recentReviews: [
    {
      issueId: 55,
      title: "Fix",
      authorLogin: "other",
      createdAt: "2026-01-02",
      status: "Merged",
      reviewStatus: "Approved",
      wasFirstReviewer: true,
      timeToFirstReview: 1,
      authorComments: 0,
      reviewerComments: 1,
      otherUserComments: 0,
      botComments: 0,
    },
  ],
};

describe("Contributor route", () => {
  it("shows the profile before stats, then metrics and monthly data independently of activity", async () => {
    const stats = pendingResponse();
    const activity = pendingResponse();
    const chart = pendingResponse();
    authenticatedFetchMock.mockImplementation(async (url) => {
      if (url.includes("/github/")) return jsonResponse(profile);
      if (url.endsWith("/users/quiet-user")) return stats.promise;
      if (url.endsWith("/metrics")) return jsonResponse(metrics);
      if (url.endsWith("/monthly-metrics")) return chart.promise;
      if (url.endsWith("/pulls?limit=25")) return activity.promise;
      throw new Error("Unexpected URL");
    });

    renderContributorRoute("quiet-user");
    expect(await screen.findByText("Quiet User")).toBeTruthy();
    expect(screen.getByText("Loading repository activity...")).toBeTruthy();
    stats.resolve(jsonResponse(activeStats));
    expect(await screen.findByText("PRs Reviewed")).toBeTruthy();
    expect(screen.getByText("Loading pull request activity...")).toBeTruthy();
    expect(screen.getByText("Loading chart")).toBeTruthy();
    chart.resolve(jsonResponse(monthly));
    expect(await screen.findByText("prs_reviewed: 3")).toBeTruthy();
    fireEvent.click(screen.getByText("Merged PRs"));
    expect(screen.getByText("prs_merged: 0")).toBeTruthy();
    activity.resolve(jsonResponse(pulls(25)));
    expect((await screen.findByTestId("data-table")).textContent).toBe("25");
    expect(authenticatedFetchMock).toHaveBeenCalledTimes(5);
  });

  it("loads only Reviewed for a review-only contributor and skips a chart without metrics", async () => {
    authenticatedFetchMock.mockImplementation(async (url) => {
      if (url.includes("/github/")) return jsonResponse({ error: "Profile offline" }, 503);
      if (url.endsWith("/metrics")) return jsonResponse({ metrics: {} });
      if (url.endsWith("/reviews?limit=25")) return jsonResponse(reviews);
      return jsonResponse({ ...createInactiveUserStats(), first_seen_timestamp: "2026-01-01" });
    });
    renderContributorRoute("reviewer");
    expect(await screen.findByText("Profile offline")).toBeTruthy();
    expect(screen.queryByText("Unable to load computed metrics.")).toBeNull();
    expect((await screen.findByTestId("data-table")).textContent).toBe("1");
    fireEvent.click(screen.getByText("Created"));
    expect(screen.getByText("No pull requests found")).toBeTruthy();
    fireEvent.click(screen.getByText("Reviewed"));
    expect(screen.getByTestId("data-table").textContent).toBe("1");
    expect(authenticatedFetchMock).toHaveBeenCalledTimes(4);
  });

  it("does not request activity or metrics when repository access is denied", async () => {
    authenticatedFetchMock.mockImplementation(async (url) =>
      url.includes("/github/") ? jsonResponse(profile) : jsonResponse({}, 403),
    );
    renderContributorRoute("quiet-user");
    expect(await screen.findByText(/Unable to load user data/)).toBeTruthy();
    expect(screen.queryByText("No Repository Activity")).toBeNull();
    expect(authenticatedFetchMock).toHaveBeenCalledTimes(2);
  });

  it("loads reviews on demand, retries locally and keeps both tabs' pages isolated across switches", async () => {
    let reviewRequests = 0;
    authenticatedFetchMock.mockImplementation(async (url) => {
      if (url.includes("/github/")) return jsonResponse(profile);
      if (url.endsWith("/metrics")) return jsonResponse(metrics);
      if (url.endsWith("/monthly-metrics")) return jsonResponse({}, 500);
      if (url.endsWith("/other/stats/pulls?limit=25")) return jsonResponse(pulls(2));
      if (url.includes("/repository/second/") && url.endsWith("/pulls?limit=25"))
        return jsonResponse(pulls(3));
      if (url.endsWith("/pulls?limit=25")) return jsonResponse(pulls(25));
      if (url.endsWith("/1/users/quiet-user/stats/pulls?limit=25&offset=25"))
        return jsonResponse(pulls(5, 25));
      if (url.endsWith("/1/users/quiet-user/stats/reviews?limit=25&offset=0")) {
        reviewRequests++;
        return reviewRequests === 1 ? jsonResponse({}, 500) : jsonResponse(reviews);
      }
      return jsonResponse(activeStats);
    });
    const router = renderContributorRoute("quiet-user");
    expect(await screen.findByText("Unable to load monthly data.")).toBeTruthy();
    expect((await screen.findByTestId("data-table")).textContent).toBe("25");
    expect(reviewRequests).toBe(0);
    fireEvent.click(screen.getByText("More"));
    await waitFor(() => expect(screen.getByTestId("data-table").textContent).toBe("30"));
    expect(screen.queryByText("More")).toBeNull();
    fireEvent.click(screen.getByText("Reviewed"));
    fireEvent.click(await screen.findByText("Retry"));
    expect((await screen.findByTestId("data-table")).textContent).toBe("1");
    fireEvent.click(screen.getByText("Created"));
    expect(screen.getByTestId("data-table").textContent).toBe("30");
    fireEvent.click(screen.getByText("Reviewed"));
    expect(screen.getByTestId("data-table").textContent).toBe("1");
    expect(reviewRequests).toBe(2);

    await act(() => router.navigate("/app/r/second/explore/contributors/quiet-user"));
    expect((await screen.findByTestId("data-table")).textContent).toBe("3");
    await act(() => router.navigate("/app/r/second/explore/contributors/other"));
    expect((await screen.findByTestId("data-table")).textContent).toBe("2");
  });

  it("renders the no activity state for a valid GitHub user with no repository activity", async () => {
    authenticatedFetchMock.mockImplementation(async (url) => {
      if (url.endsWith("/api/github/users/quiet-user")) {
        return jsonResponse(profile);
      }

      if (url.endsWith("/api/repository/1/users/quiet-user")) {
        return jsonResponse(createInactiveUserStats());
      }

      throw new Error(`Unexpected URL ${url}`);
    });

    renderContributorRoute("quiet-user");

    expect(await screen.findByText("Quiet User")).toBeTruthy();
    expect(await screen.findByText("No Repository Activity")).toBeTruthy();
    expect(screen.queryByText("Pull Request Activity")).toBeNull();
    expect(screen.queryByText("User Stats")).toBeNull();
    expect(authenticatedFetchMock).toHaveBeenCalledTimes(2);
  });

  it("renders the route 404 boundary for an invalid GitHub username", async () => {
    authenticatedFetchMock.mockImplementation(async (url) => {
      if (url.endsWith("/api/github/users/missing-user")) {
        return jsonResponse({ error: "GitHub user not found" }, 404);
      }

      if (url.endsWith("/api/repository/1/users/missing-user")) {
        return jsonResponse(createInactiveUserStats());
      }

      throw new Error(`Unexpected URL ${url}`);
    });

    renderContributorRoute("missing-user");

    expect(await screen.findByText("404")).toBeTruthy();
    expect(screen.getByText("GitHub user not found")).toBeTruthy();
    expect(
      screen.getByText(
        "This contributor page doesn't exist because the GitHub username couldn't be found.",
      ),
    ).toBeTruthy();

    await waitFor(() => {
      expect(screen.queryByText("No Repository Activity")).toBeNull();
    });
  });
});
