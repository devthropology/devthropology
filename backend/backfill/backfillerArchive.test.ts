import { expect, test, vi } from "vitest";
import { GhApi } from "../api/ghApi.ts";
import { Backfiller } from "./backfiller.ts";
import type { HydratedIssue } from "../models/gh/issue.ts";
import { IssueType } from "../models/gh/issueType.ts";
import { State } from "../models/gh/state.ts";
import type { IRepository } from "../repository/repository.ts";
import { GithubArchiveError } from "../features/githubArchive/githubArchiveTypes.ts";
import { RateExceededError } from "../models/errors/RateExceededError.ts";
import { InvalidPullError } from "../models/errors/InvalidPullError.ts";
import { GithubResponseStatusError } from "../models/errors/githubResponseErrors.ts";

function setup(type = IssueType.PULL_REQUEST, state = State.CLOSED) {
  const issue: HydratedIssue = {
    number: 42,
    type,
    state,
    title: "test",
    body: "body",
    user: { id: 1, login: "author" },
    created_at: new Date(),
    updated_at: new Date(),
    closed_at: state === State.CLOSED ? new Date() : null,
  };
  const api = new GhApi("org", "repo", "user", "unused");
  vi.spyOn(api, "getRateLimit").mockResolvedValue({
    rate: { limit: 5000, used: 0, remaining: 5000, reset: 0 },
  });
  vi.spyOn(api, "getMostRecentIssue").mockResolvedValue(42);
  const responses = [
    {
      endpoint: "https://api.github.com/repos/org/repo/issues/42",
      status: 200,
      response: { extra: "raw field" },
    },
  ];
  vi.spyOn(api, "getFullIssue").mockImplementation(async (number) => ({
    issue: { ...issue, number },
    responses: number === 42 ? responses : [{ endpoint: "other", status: 200, response: {} }],
  }));
  const repo = {
    insertIssue: vi.fn().mockResolvedValue(undefined),
    getClosedIssues: vi.fn().mockResolvedValue([]),
    getOpenNonPullRequestIssues: vi.fn().mockResolvedValue([]),
    getLowestIssueId: vi.fn().mockResolvedValue(43),
    updateUserActivity: vi.fn().mockResolvedValue(undefined),
  };
  const archive = {
    save: vi.fn().mockResolvedValue(undefined),
    uploadPending: vi.fn().mockResolvedValue(0),
  };
  const logs: string[] = [];
  const backfiller = new Backfiller(api, repo as unknown as IRepository, {
    archive,
    silent: true,
    onLog: (event) => logs.push(event.message),
  });
  return { backfiller, repo, api, archive, responses, logs, issue };
}

test.each([
  [IssueType.PULL_REQUEST, State.CLOSED, true],
  [IssueType.PULL_REQUEST, State.OPEN, false],
  [IssueType.ISSUE, State.OPEN, true],
  [IssueType.ISSUE, State.CLOSED, true],
  [IssueType.NOT_FOUND, State.CLOSED, false],
  [IssueType.DELETED, State.CLOSED, false],
  [IssueType.MOVED, State.CLOSED, false],
])("archive eligibility: type=%s state=%s included=%s", async (type, state, included) => {
  const f = setup(type, state);
  f.archive.save.mockImplementation(async () => {
    expect(f.repo.insertIssue).toHaveBeenCalledTimes(1);
  });
  await f.backfiller.syncPullRequests({ mode: "LATEST", count: 1 });
  expect(f.archive.save).toHaveBeenCalledTimes(included ? 1 : 0);
  if (included)
    expect(f.archive.save).toHaveBeenCalledWith(
      expect.objectContaining({ number: 42, responses: f.responses }),
    );
});

test("resumed backfill records a pull 404 without archiving the partial response", async () => {
  const f = setup();
  vi.mocked(f.api.getFullIssue).mockRejectedValue(new InvalidPullError(42));

  await f.backfiller.syncPullRequests({ mode: "LAST_SEEN", count: 1 });

  expect(f.repo.insertIssue).toHaveBeenCalledWith(
    expect.objectContaining({
      number: 42,
      type: IssueType.PULL_REQUEST_NOT_FOUND,
      state: State.CLOSED,
      closed_at: new Date(0),
    }),
    expect.anything(),
  );
  expect(f.archive.save).not.toHaveBeenCalled();
});

test("a 404 fetching PR files still stops backfill without a tombstone", async () => {
  const f = setup();
  vi.mocked(f.api.getFullIssue).mockRejectedValue(
    new GithubResponseStatusError("https://api.github.com/repos/org/repo/pulls/42/files", 404, {}),
  );

  const progress = await f.backfiller.syncPullRequests({ mode: "LATEST_PULL_REQUESTS", count: 4 });

  expect(progress.processedCount).toBe(0);
  expect(progress.hitRateLimit).toBe(false);
  expect(progress.interruption?.message).toContain("fetch issue #42");
  expect(vi.mocked(f.api.getFullIssue).mock.calls).toEqual([[42], [41]]);
  expect(f.repo.insertIssue).not.toHaveBeenCalled();
  expect(f.archive.save).not.toHaveBeenCalled();
});

test("failed DB writes stop LAST_SEEN before storing lower numbers and never enter the archive", async () => {
  const f = setup();
  f.repo.insertIssue.mockRejectedValue(new Error("transaction rolled back"));
  const progress = await f.backfiller.syncPullRequests({ mode: "LAST_SEEN", count: 4 });
  expect(progress.processedCount).toBe(0);
  expect(progress.interruption?.message).toContain("insert issue #42");
  expect(f.repo.insertIssue).toHaveBeenCalledTimes(1);
  expect(f.archive.save).not.toHaveBeenCalled();
});

test("uploads finalized captures even after a disk-write failure", async () => {
  const f = setup();
  const failure = new GithubArchiveError("disk full");
  f.archive.save.mockRejectedValue(failure);
  await expect(f.backfiller.syncPullRequests({ mode: "LATEST", count: 1 })).rejects.toBe(failure);
  expect(f.archive.uploadPending).toHaveBeenCalledTimes(1);
  expect(f.repo.insertIssue).toHaveBeenCalledTimes(1);
});

test.each(["LATEST", "LAST_SEEN", "LATEST_PULL_REQUESTS"] as const)(
  "uploads once after all sync work: %s",
  async (mode) => {
    const f = setup();
    const events: string[] = [];
    f.repo.insertIssue.mockImplementation(async () => {
      events.push("insert");
    });
    f.archive.save.mockImplementation(async () => {
      events.push("save");
    });
    f.repo.updateUserActivity.mockImplementation(async () => {
      events.push("postprocess");
    });
    f.archive.uploadPending.mockImplementation(async () => {
      events.push("upload");
      return 1;
    });
    await f.backfiller.syncPullRequests({ mode, count: 1 });
    expect(events).toEqual(["insert", "save", "postprocess", "upload"]);
  },
);

test("preserves original sync error if final upload also fails", async () => {
  const f = setup();
  const original = new Error("sync failure");
  vi.mocked(f.api.getRateLimit).mockRejectedValue(original);
  f.archive.uploadPending.mockRejectedValue(new GithubArchiveError("R2 unavailable"));
  await expect(f.backfiller.syncPullRequests({ mode: "LATEST", count: 1 })).rejects.toBe(original);
  expect(f.archive.uploadPending).toHaveBeenCalledTimes(1);
});

test("rate-limit early exit still uploads pending captures and preserves progress", async () => {
  const f = setup();
  vi.mocked(f.api.getFullIssue).mockRejectedValue(new RateExceededError(Date.now() + 60_000));
  const progress = await f.backfiller.syncPullRequests({ mode: "LATEST_PULL_REQUESTS", count: 1 });
  expect(f.repo.insertIssue).not.toHaveBeenCalled();
  expect(f.archive.save).not.toHaveBeenCalled();
  expect(progress.hitRateLimit).toBe(true);
  expect(progress.nextStartIssueNumber).toBe(42);
  expect(f.archive.uploadPending).toHaveBeenCalledTimes(1);
});

test("waits for both fetches and writes in order before starting the odd final batch", async () => {
  const { api, repo, backfiller, issue, logs, archive } = setup();
  const first = Promise.withResolvers<void>();
  const secondFetched = Promise.withResolvers<void>();
  const saved = Promise.withResolvers<void>();
  const allowNext = Promise.withResolvers<void>();
  const fetchIssue = vi.mocked(api.getFullIssue).mockImplementation(async (number) => {
    if (number === 42) await first.promise;
    if (number === 40) secondFetched.resolve();
    return {
      issue: { ...issue, number },
      responses: [{ endpoint: "issue", status: 200, response: { number } }],
    };
  });
  repo.getClosedIssues.mockResolvedValue([41]);
  archive.save.mockImplementation(async ({ number }) => {
    if (number === 40) {
      saved.resolve();
      await allowNext.promise;
    }
  });

  const run = backfiller.syncPullRequests({ mode: "LATEST", count: 3 });
  await secondFetched.promise;
  expect(fetchIssue.mock.calls).toEqual([[42], [40]]);
  expect(repo.insertIssue).not.toHaveBeenCalled();
  first.resolve();
  await saved.promise;
  expect(fetchIssue).toHaveBeenCalledTimes(2);
  allowNext.resolve();
  expect((await run).processedCount).toBe(3);
  expect(fetchIssue.mock.calls).toEqual([[42], [40], [39]]);
  expect(repo.insertIssue.mock.calls.map(([row]) => row.number)).toEqual([42, 40, 39]);
  expect(
    archive.save.mock.calls.map(([row]) => [row.number, row.responses[0].response.number]),
  ).toEqual([
    [42, 42],
    [40, 40],
    [39, 39],
  ]);
  expect(logs.filter((line) => /^(Issue |Skipped )/.test(line))).toEqual([
    expect.stringMatching(/^Issue 42 /),
    "Skipped issue 41",
    expect.stringMatching(/^Issue 40 /),
    expect.stringMatching(/^Issue 39 /),
  ]);
  expect(logs).toContainEqual(
    expect.stringMatching(/^Sync summary:[\s\S]*GitHub fetch[\s\S]*Post-processing[\s\S]*Total/),
  );
  expect(archive.uploadPending).toHaveBeenCalledTimes(1);
});

test.each([false, true])(
  "a sibling throttle survives an earlier fetch failure (secondary=%s)",
  async (secondary) => {
    const { api, repo, backfiller } = setup();
    const limit = new RateExceededError(Date.now() + 1_000, secondary);
    vi.mocked(api.getFullIssue)
      .mockRejectedValueOnce(new Error("GitHub unavailable"))
      .mockRejectedValueOnce(limit);
    // The shared request guard no longer blocks, but the rejected fetch still matters to cron.
    const now = vi.spyOn(Date, "now").mockReturnValue(limit.retryAt + 1);
    try {
      const progress = await backfiller.syncPullRequests({
        mode: "LATEST_PULL_REQUESTS",
        count: 3,
      });
      expect(progress.interruption?.message).toContain("fetch issue #42");
      expect(progress.nextStartIssueNumber).toBe(42);
      expect(progress.rateLimit).toBe(limit);
      expect(progress.hitRateLimit).toBe(true);
      expect(api.getFullIssue).toHaveBeenCalledTimes(2);
      expect(repo.insertIssue).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
    }
  },
);

test("a successful response using the last request preserves the quota signal after a sibling 500", async () => {
  const { api, backfiller, issue, repo } = setup(IssueType.ISSUE, State.OPEN);
  vi.mocked(api.getFullIssue).mockRestore();
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    if (String(url).endsWith("/issues/42")) return Response.json({}, { status: 500 });
    return Response.json({ ...issue, number: 41 }, { headers: { "x-ratelimit-remaining": "0" } });
  });
  try {
    const progress = await backfiller.syncPullRequests({ mode: "LATEST_PULL_REQUESTS", count: 3 });
    expect(progress.interruption?.message).toContain("fetch issue #42");
    expect(progress.nextStartIssueNumber).toBe(42);
    expect(progress.rateLimit?.secondary).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(repo.insertIssue).not.toHaveBeenCalled();
  } finally {
    fetch.mockRestore();
  }
});

test("a secondary throttle wins over primary exhaustion without changing the first failure", async () => {
  const { api, backfiller } = setup();
  const primary = new RateExceededError(Date.now() + 60_000);
  const secondary = new RateExceededError(Date.now() + 1_000, true);
  vi.mocked(api.getFullIssue).mockRejectedValueOnce(primary).mockRejectedValueOnce(secondary);
  const progress = await backfiller.syncPullRequests({ mode: "LATEST_PULL_REQUESTS", count: 2 });
  expect(progress.interruption).toBe(primary);
  expect(progress.rateLimit).toBe(secondary);
  expect(progress.nextStartIssueNumber).toBe(42);
});

test.each([42, 41])(
  "stops at throttled #%i without skipping a gap or probing quota again",
  async (blocked) => {
    const { api, repo, backfiller, issue, archive } = setup();
    const limit = new RateExceededError(Date.now() + 60_000);
    vi.mocked(api.getFullIssue).mockImplementation(async (number) => {
      if (number === blocked) throw limit;
      return { issue: { ...issue, number }, responses: [] };
    });
    const progress = await backfiller.syncPullRequests({ mode: "LATEST_PULL_REQUESTS", count: 5 });
    expect(progress.interruption).toBe(limit);
    expect(progress.nextStartIssueNumber).toBe(blocked);
    expect(progress.processedCount).toBe(42 - blocked);
    expect(api.getFullIssue).toHaveBeenCalledTimes(2);
    expect(api.getRateLimit).toHaveBeenCalledTimes(1);
    expect(repo.insertIssue.mock.calls.map(([row]) => row.number)).toEqual(
      blocked === 42 ? [] : [42],
    );
    expect(archive.save).toHaveBeenCalledTimes(42 - blocked);
    expect(archive.uploadPending).toHaveBeenCalledTimes(1);
  },
);

test("a cron resume starts at the interrupted issue and counts only eligible issues", async () => {
  const { api, repo, backfiller } = setup();
  repo.getClosedIssues.mockResolvedValue([39]);
  repo.getOpenNonPullRequestIssues.mockResolvedValue([38]);
  const progress = await backfiller.syncPullRequests({
    mode: "LATEST_PULL_REQUESTS",
    startIssueNumber: 40,
    count: 2,
  });
  expect(api.getMostRecentIssue).not.toHaveBeenCalled();
  expect(vi.mocked(api.getFullIssue).mock.calls).toEqual([[40], [37]]);
  expect(progress).toEqual({
    requestedCount: 2,
    processedCount: 2,
    hitRateLimit: false,
    nextStartIssueNumber: null,
  });
});

test("latest skips closed issues but still checks known open non-PRs", async () => {
  const { api, repo, backfiller } = setup();
  repo.getClosedIssues.mockResolvedValue([42]);
  repo.getOpenNonPullRequestIssues.mockResolvedValue([41]);
  await backfiller.syncPullRequests({ mode: "LATEST", count: 1 });
  expect(vi.mocked(api.getFullIssue).mock.calls).toEqual([[41]]);
});

test("last seen walks back from the lowest stored number without querying GitHub for latest", async () => {
  const { api, repo, backfiller } = setup();
  repo.getLowestIssueId.mockResolvedValue(3);
  await backfiller.syncPullRequests({ mode: "LAST_SEEN", count: 5 });
  expect(api.getMostRecentIssue).not.toHaveBeenCalled();
  expect(repo.getClosedIssues).not.toHaveBeenCalled();
  expect(vi.mocked(api.getFullIssue).mock.calls).toEqual([[2], [1]]);
});
