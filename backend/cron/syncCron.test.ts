import { expect, test, vi } from "vitest";
import { deepStrictEqual as assertEquals } from "node:assert/strict";
import { orderRepositoriesForRun, runSyncCron } from "./syncCron.ts";
import { Backfiller } from "../backfill/backfiller.ts";
import { RateExceededError } from "../models/errors/RateExceededError.ts";
import { SyncCronRepositoryWithDetails } from "../models/syncCron/syncCronRepository.ts";
import { SyncCronRepository } from "../repository/syncCronRepository.ts";
import type { SqlClient } from "../repository/sqlClient.ts";

vi.mock("../features/githubArchive/githubArchiveService.ts", () => ({
  githubArchiveFromEnv: () => undefined,
}));

function buildRepository(
  syncCronRepositoryId: number,
  repositoryId: number,
): SyncCronRepositoryWithDetails {
  return {
    sync_cron_repository_id: syncCronRepositoryId,
    repository_id: repositoryId,
    batch_size: 500,
    active: true,
    inserted_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    org: "example",
    name: `repo-${repositoryId}`,
  };
}

test.each([false, true])(
  "cron uses the sibling throttle to retry the first failed issue only on primary exhaustion (secondary=%s)",
  async (secondary) => {
    const repository = { ...buildRepository(10, 1), batch_size: 3 };
    const metadata = SyncCronRepository.prototype;
    vi.spyOn(metadata, "getActiveRepositories").mockResolvedValue([repository]);
    vi.spyOn(metadata, "getLatestRun").mockResolvedValue(null);
    vi.spyOn(metadata, "getApiKeysForRepository").mockResolvedValue(
      [1, 2].map((id) => ({
        sync_api_key_id: id,
        active: true,
        gh_username: "user",
        api_key: "unused",
        inserted_at: repository.inserted_at,
        updated_at: repository.updated_at,
      })),
    );
    vi.spyOn(metadata, "insertRun").mockImplementation(vi.fn());
    const sync = vi
      .spyOn(Backfiller.prototype, "syncPullRequests")
      .mockResolvedValueOnce({
        requestedCount: 3,
        processedCount: 1,
        hitRateLimit: true,
        nextStartIssueNumber: 41,
        interruption: new Error("Could not fetch issue #41"),
        rateLimit: new RateExceededError(Date.now() + 60_000, secondary),
      })
      .mockResolvedValueOnce({
        requestedCount: 2,
        processedCount: 2,
        hitRateLimit: false,
        nextStartIssueNumber: null,
      });
    try {
      const [summary] = await runSyncCron(vi.fn() as unknown as SqlClient);
      expect(sync).toHaveBeenCalledTimes(secondary ? 1 : 2);
      expect(summary).toMatchObject(
        secondary
          ? { outcomeCode: "PARTIAL_RATE_LIMIT", processedCount: 1, apiKeysUsed: 1 }
          : { outcomeCode: "COMPLETE", processedCount: 3, apiKeysUsed: 2 },
      );
      if (!secondary) {
        expect(sync).toHaveBeenLastCalledWith({
          mode: "LATEST_PULL_REQUESTS",
          startIssueNumber: 41,
          count: 2,
        });
      }
    } finally {
      vi.restoreAllMocks();
    }
  },
);

test("orderRepositoriesForRun retries the last partial repository first", () => {
  const repositories = [buildRepository(10, 1), buildRepository(11, 2), buildRepository(12, 3)];

  const ordered = orderRepositoriesForRun(repositories, {
    sync_cron_repository_id: 11,
    outcome_code: "PARTIAL_RATE_LIMIT",
  });

  assertEquals(
    ordered.map((repository) => repository.repository_id),
    [2, 3, 1],
  );
});

test("orderRepositoriesForRun advances after a complete repository", () => {
  const repositories = [buildRepository(10, 1), buildRepository(11, 2), buildRepository(12, 3)];

  const ordered = orderRepositoriesForRun(repositories, {
    sync_cron_repository_id: 11,
    outcome_code: "COMPLETE",
  });

  assertEquals(
    ordered.map((repository) => repository.repository_id),
    [3, 1, 2],
  );
});

test("orderRepositoriesForRun wraps to the first repository after the end", () => {
  const repositories = [buildRepository(10, 1), buildRepository(11, 2), buildRepository(12, 3)];

  const ordered = orderRepositoriesForRun(repositories, {
    sync_cron_repository_id: 12,
    outcome_code: "COMPLETE",
  });

  assertEquals(
    ordered.map((repository) => repository.repository_id),
    [1, 2, 3],
  );
});
