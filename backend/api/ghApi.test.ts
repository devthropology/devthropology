import { expect, test, vi } from "vitest";
import {
  deepStrictEqual as assertEquals,
  ok as assert,
  rejects as assertRejects,
} from "node:assert/strict";
import { GhApi } from "./ghApi.ts";
import {
  GithubResponseParseError,
  GithubResponseShapeError,
  GithubResponseStatusError,
} from "../models/errors/githubResponseErrors.ts";
import { RateExceededError } from "../models/errors/RateExceededError.ts";
import { mockFetch } from "../test/mock_fetch.ts";

const owner = "posthog";
const repo = "posthog";
const issueNumber = 46113;
const issueUrl = `https://api.github.com/repos/${owner}/${repo}/issues/${issueNumber}`;
const pullUrl = `https://api.github.com/repos/${owner}/${repo}/pulls/${issueNumber}`;

test("GhApi getIssue includes endpoint, status, response, and zod error for malformed payload", async () => {
  const payload = { message: "temporary GitHub hiccup" };
  mockFetch({
    [issueUrl]: {
      body: payload,
      status: 200,
    },
  });

  const api = new GhApi(owner, repo, "user", "token");
  await assertRejects(
    () => api.getIssue(issueNumber),
    (error: unknown) => {
      assert(error instanceof GithubResponseParseError);
      assertEquals(error.endpoint, issueUrl);
      assertEquals(error.status, 200);
      assertEquals(error.response, payload);
      assertEquals(error.cause, error.zodError);
      assert(error.message.includes("BasicIssueSchema"));
      assert(error.message.includes(issueUrl));
      assert(error.message.includes(JSON.stringify(payload)));
      assert(error.zodError.issues.some((issue) => issue.path[0] === "user"));
      const logPayload = JSON.stringify(error);
      assert(logPayload.includes("GithubResponseParseError"));
      assert(logPayload.includes(issueUrl));
      assert(logPayload.includes(JSON.stringify(payload)));
      return true;
    },
  );
});

test("GhApi getFullIssue includes pull endpoint and response for malformed pull payload", async () => {
  const payload = { message: "pull endpoint returned a non-pull payload" };
  mockFetch({
    [issueUrl]: {
      body: closedPullRequestIssue(),
      status: 200,
    },
    [pullUrl]: {
      body: payload,
      status: 200,
    },
  });

  const api = new GhApi(owner, repo, "user", "token");

  await assertRejects(
    () => api.getFullIssue(issueNumber),
    (error: unknown) => {
      assert(error instanceof GithubResponseParseError);
      assertEquals(error.endpoint, pullUrl);
      assertEquals(error.status, 200);
      assertEquals(error.response, payload);
      assertEquals(error.cause, error.zodError);
      assert(error.message.includes("PullRequestSchema"));
      assert(error.message.includes(pullUrl));
      assert(error.message.includes(JSON.stringify(payload)));
      const logPayload = JSON.stringify(error);
      assert(logPayload.includes("GithubResponseParseError"));
      assert(logPayload.includes(pullUrl));
      assert(logPayload.includes(JSON.stringify(payload)));
      return true;
    },
  );
});

test("GhApi paginated PR components include endpoint, status, and response for non-array payload", async () => {
  const filesUrl = `https://api.github.com/repos/${owner}/${repo}/pulls/${issueNumber}/files?per_page=100&page=1`;
  const payload = { message: "API returned an object instead of a list" };
  mockFetch({
    [filesUrl]: {
      body: payload,
      status: 200,
    },
  });

  const api = new GhApi(owner, repo, "user", "token");

  await assertRejects(
    () => api.getPullRequestFilesById(issueNumber),
    (error: unknown) => {
      assert(error instanceof GithubResponseShapeError);
      assertEquals(error.endpoint, filesUrl);
      assertEquals(error.status, 200);
      assertEquals(error.response, payload);
      assert(error.message.includes("expected array"));
      assert(error.message.includes(filesUrl));
      assert(error.message.includes(JSON.stringify(payload)));
      const logPayload = JSON.stringify(error);
      assert(logPayload.includes("GithubResponseShapeError"));
      assert(logPayload.includes(filesUrl));
      assert(logPayload.includes(JSON.stringify(payload)));
      return true;
    },
  );
});

test("GhApi paginated PR components include endpoint, status, and response for non-OK payload", async () => {
  const filesUrl = `https://api.github.com/repos/${owner}/${repo}/pulls/${issueNumber}/files?per_page=100&page=1`;
  const payload = { message: "GitHub is unavailable" };
  mockFetch({
    [filesUrl]: {
      body: payload,
      status: 500,
    },
  });

  const api = new GhApi(owner, repo, "user", "token");

  await assertRejects(
    () => api.getPullRequestFilesById(issueNumber),
    (error: unknown) => {
      assert(error instanceof GithubResponseStatusError);
      assertEquals(error.endpoint, filesUrl);
      assertEquals(error.status, 500);
      assertEquals(error.response, payload);
      assert(error.message.includes(filesUrl));
      assert(error.message.includes(JSON.stringify(payload)));
      return true;
    },
  );
});

test("GhApi paginated PR components throw RateExceededError for 403 responses", async () => {
  const filesUrl = `https://api.github.com/repos/${owner}/${repo}/pulls/${issueNumber}/files?per_page=100&page=1`;
  mockFetch({
    [filesUrl]: {
      body: {
        message: "API rate limit exceeded",
        status: "403",
      },
      status: 403,
    },
  });

  const api = new GhApi(owner, repo, "user", "token");

  await assertRejects(() => api.getPullRequestFilesById(issueNumber), RateExceededError);
});

test("GhApi collections throw RateExceededError for 403 responses", async () => {
  const teamsUrl = `https://api.github.com/orgs/${owner}/teams?per_page=100&page=1`;
  mockFetch({
    [teamsUrl]: {
      body: {
        message: "API rate limit exceeded",
        status: "403",
      },
      status: 403,
    },
  });

  const api = new GhApi(owner, repo, "user", "token");

  await assertRejects(() => api.getOrgTeams(owner), RateExceededError);
});

test("GhApi collections include endpoint, status, and response for non-array payload", async () => {
  const teamsUrl = `https://api.github.com/orgs/${owner}/teams?per_page=100&page=1`;
  const payload = { message: "API returned an object instead of a list" };
  mockFetch({
    [teamsUrl]: {
      body: payload,
      status: 200,
    },
  });

  const api = new GhApi(owner, repo, "user", "token");

  await assertRejects(
    () => api.getOrgTeams(owner),
    (error: unknown) => {
      assert(error instanceof GithubResponseShapeError);
      assertEquals(error.endpoint, teamsUrl);
      assertEquals(error.status, 200);
      assertEquals(error.response, payload);
      assert(error.message.includes("expected array"));
      assert(error.message.includes(teamsUrl));
      assert(error.message.includes(JSON.stringify(payload)));
      return true;
    },
  );
});

test("GhApi collections include endpoint, status, and response for non-OK payload", async () => {
  const teamsUrl = `https://api.github.com/orgs/${owner}/teams?per_page=100&page=1`;
  const payload = { message: "GitHub is unavailable" };
  mockFetch({
    [teamsUrl]: {
      body: payload,
      status: 500,
    },
  });

  const api = new GhApi(owner, repo, "user", "token");

  await assertRejects(
    () => api.getOrgTeams(owner),
    (error: unknown) => {
      assert(error instanceof GithubResponseStatusError);
      assertEquals(error.endpoint, teamsUrl);
      assertEquals(error.status, 500);
      assertEquals(error.response, payload);
      assert(error.message.includes(teamsUrl));
      assert(error.message.includes(JSON.stringify(payload)));
      return true;
    },
  );
});

function closedPullRequest() {
  return {
    ...closedPullRequestIssue(),
    merged_at: null,
    merge_commit_sha: null,
    head: { ref: "branch" },
    base: { ref: "main" },
    comments: 0,
    review_comments: 0,
    commits: 1,
    changed_files: 1,
    additions: 1,
    deletions: 0,
  };
}

test("PR sync preserves linked accounts when GitHub returns null emails", async ({
  onTestFinished,
}) => {
  const originalFetch = globalThis.fetch;
  onTestFinished(() => {
    globalThis.fetch = originalFetch;
  });
  const user = { id: 42, login: "reviewer", email: null };
  const pull = { ...closedPullRequest(), merged_at: "2026-01-29T06:56:27Z", merged_by: user };
  const commit = {
    sha: "abc",
    author: user,
    committer: user,
    commit: { message: "Fix bug", committer: { date: pull.merged_at } },
  };
  mockFetch({
    [issueUrl]: { status: 200, body: closedPullRequestIssue() },
    [pullUrl]: { status: 200, body: pull },
    [`${pullUrl}/commits?per_page=100&page=1`]: { status: 200, body: [commit] },
    [`${pullUrl}/files?per_page=100&page=1`]: { status: 200, body: [] },
    [`${pullUrl}/reviews?per_page=100&page=1`]: { status: 200, body: [] },
  });

  const { issue } = await new GhApi(owner, repo, "", undefined).getFullIssue(issueNumber);
  expect(issue.hydrated_pull_request).toMatchObject({
    merged_by: user,
    commitList: [{ author: user, committer: user, user }],
  });
});

test("concurrent PR fetches keep each raw response and page with its own issue", async () => {
  const api = new GhApi(owner, repo, "", undefined);
  const file = { filename: "x", status: "added", additions: 1, deletions: 0, changes: 1 };
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    const [kind, id, component] = url.pathname.split("/").slice(4);
    const number = Number(id);
    if (kind === "issues") return Response.json({ ...closedPullRequestIssue(), number });
    if (!component) return Response.json({ ...closedPullRequest(), number });
    if (component === "files" && url.searchParams.get("page") === "1") {
      return Response.json(Array(100).fill({ ...file, raw: number }));
    }
    return Response.json([]);
  });
  try {
    const results = await Promise.all([api.getFullIssue(42), api.getFullIssue(41)]);
    for (const { issue, responses } of results) {
      expect(responses).toHaveLength(6);
      expect(responses.every((page) => page.endpoint.includes(`/${issue.number}`))).toBe(true);
      const files = responses.filter((page) => page.endpoint.includes("/files?"));
      expect(files[0].response).toEqual(Array(100).fill({ ...file, raw: issue.number }));
      expect(files[1].response).toEqual([]);
    }
  } finally {
    fetch.mockRestore();
  }
});

test.each([500, 403])("another issue's 429 does not replace a component's %i", async (status) => {
  const api = new GhApi(owner, repo, "", undefined);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url === issueUrl) return Response.json(closedPullRequestIssue());
    if (url === pullUrl) return Response.json(closedPullRequest());
    if (url.includes("/files?")) {
      started.resolve();
      await release.promise;
      // The next page will be blocked locally by #41, not rejected by GitHub.
      return Response.json(
        Array(100).fill({ filename: "x", status: "added", additions: 1, deletions: 0, changes: 1 }),
      );
    }
    if (url.includes("/commits?")) {
      await release.promise;
      return Response.json({}, { status, headers: { "x-ratelimit-remaining": "0" } });
    }
    if (url.endsWith("/issues/41")) {
      return Response.json({}, { status: 429, headers: { "Retry-After": "60" } });
    }
    return Response.json([]);
  });
  try {
    const first = api.getFullIssue(issueNumber);
    await started.promise;
    await expect(api.getFullIssue(41)).rejects.toMatchObject({ secondary: true });
    release.resolve();
    if (status === 500) {
      await expect(first).rejects.toBeInstanceOf(GithubResponseStatusError);
    } else {
      await expect(first).rejects.toMatchObject({ secondary: false });
    }
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(api.getActiveRateLimit()?.secondary).toBe(true);
  } finally {
    release.resolve();
    fetch.mockRestore();
  }
});

test("a failed component waits for sibling requests and throttling stops further pages", async () => {
  const api = new GhApi(owner, repo, "", undefined);
  const release = Promise.withResolvers<void>();
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url === issueUrl) return Response.json(closedPullRequestIssue());
    if (url === pullUrl) return Response.json(closedPullRequest());
    if (url.includes("/commits?"))
      return Response.json({}, { status: 429, headers: { "Retry-After": "120" } });
    if (url.includes("/files?")) {
      await release.promise;
      return Response.json(
        Array(100).fill({ filename: "x", status: "added", additions: 1, deletions: 0, changes: 1 }),
      );
    }
    return Response.json([]);
  });
  try {
    const done = vi.fn();
    const run = api.getFullIssue(issueNumber).then(done, done);
    await vi.waitFor(() => expect(api.getActiveRateLimit()?.secondary).toBe(true));
    expect(done).not.toHaveBeenCalled();
    release.resolve();
    await run;
    expect(done).toHaveBeenCalledWith(expect.any(RateExceededError));
    expect(fetch).toHaveBeenCalledTimes(5);
  } finally {
    release.resolve();
    fetch.mockRestore();
  }
});

test.each([
  [403, {}, "Resource not accessible", "denied"],
  [403, { "x-ratelimit-remaining": "0" }, "API rate limit exceeded", "primary"],
  [403, {}, "You have exceeded a secondary rate limit", "secondary"],
  [429, { "retry-after": "90" }, "Too many requests", "secondary"],
] as const)("GitHub status %i: %s (%s)", async (status, headers, message, expected) => {
  const api = new GhApi(owner, repo, "", undefined);
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json({ message }, { status, headers }));
  try {
    const start = Date.now();
    if (expected === "denied") {
      await expect(api.getIssue(10)).rejects.toBeInstanceOf(GithubResponseStatusError);
      expect(api.getActiveRateLimit()).toBeUndefined();
    } else {
      await expect(api.getIssue(10)).rejects.toBeInstanceOf(RateExceededError);
      expect(api.getActiveRateLimit()?.secondary).toBe(expected === "secondary");
      if (status === 429)
        expect(api.getActiveRateLimit()?.retryAt).toBeGreaterThanOrEqual(start + 90_000);
      await expect(api.getIssue(9)).rejects.toBeInstanceOf(RateExceededError);
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  } finally {
    fetch.mockRestore();
  }
});

function closedPullRequestIssue() {
  return {
    user: { id: 1, login: "octocat" },
    title: "Test PR",
    number: issueNumber,
    state: "closed",
    body: null,
    created_at: "2026-01-28T03:56:07Z",
    updated_at: "2026-01-29T06:56:29Z",
    closed_at: "2026-01-29T06:56:27Z",
    pull_request: {
      url: pullUrl,
    },
  };
}
