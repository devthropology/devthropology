import { createBackfiller } from "../features/sync/createBackfiller.ts";
import { GhApi } from "../api/ghApi.ts";
import { RateExceededError } from "../models/errors/RateExceededError.ts";
import { SyncApiKey } from "../models/sync/syncApiKey.ts";
import { SyncCronOutcomeCode } from "../models/syncCron/syncCronRun.ts";
import { SyncCronRepositoryWithDetails } from "../models/syncCron/syncCronRepository.ts";
import { SyncCronRepository } from "../repository/syncCronRepository.ts";
import { SqlClient } from "../repository/sqlClient.ts";

export interface SyncCronRunSummary {
  repository: SyncCronRepositoryWithDetails;
  outcomeCode: SyncCronOutcomeCode;
  requestedCount: number;
  processedCount: number;
  apiKeysUsed: number;
}

export async function runSyncCron(sql: SqlClient): Promise<SyncCronRunSummary[]> {
  const syncCronRepository = new SyncCronRepository(sql);
  const repositories = await syncCronRepository.getActiveRepositories();

  if (repositories.length === 0) {
    console.warn("No sync cron repositories configured; exiting early.");
    return [];
  }

  const latestRun = await syncCronRepository.getLatestRun();
  const repositoriesToRun = orderRepositoriesForRun(repositories, latestRun);
  const exhaustedApiKeys = new Set<number>();
  const summaries: SyncCronRunSummary[] = [];

  console.log(`Starting sync cron for ${repositoriesToRun.length} repositories.`);

  for (const repository of repositoriesToRun) {
    const summary = await runRepositorySync(repository, sql, syncCronRepository, exhaustedApiKeys);
    summaries.push(summary);

    if (summary.outcomeCode === "PARTIAL_RATE_LIMIT") {
      break;
    }
  }

  console.log("Sync cron completed.");
  return summaries;
}

export function orderRepositoriesForRun(
  repositories: SyncCronRepositoryWithDetails[],
  latestRun: {
    sync_cron_repository_id: number;
    outcome_code: SyncCronOutcomeCode;
  } | null,
): SyncCronRepositoryWithDetails[] {
  if (repositories.length <= 1 || latestRun === null) {
    return repositories;
  }

  const currentIndex = repositories.findIndex(
    (repository) => repository.sync_cron_repository_id === latestRun.sync_cron_repository_id,
  );
  if (currentIndex === -1) {
    return repositories;
  }

  const startIndex =
    latestRun.outcome_code === "COMPLETE" ? (currentIndex + 1) % repositories.length : currentIndex;

  return [...repositories.slice(startIndex), ...repositories.slice(0, startIndex)];
}

async function runRepositorySync(
  repository: SyncCronRepositoryWithDetails,
  sql: SqlClient,
  syncCronRepository: SyncCronRepository,
  exhaustedApiKeys: Set<number>,
): Promise<SyncCronRunSummary> {
  const startedAt = new Date();
  const allowedApiKeys = await syncCronRepository.getApiKeysForRepository(
    repository.sync_cron_repository_id,
  );

  let processedCount = 0;
  let apiKeysUsed = 0;
  let nextStartIssueNumber: number | null = null;
  let outcomeCode: SyncCronOutcomeCode = "COMPLETE";

  while (processedCount < repository.batch_size) {
    const apiKey = pickNextApiKey(allowedApiKeys, exhaustedApiKeys);
    if (!apiKey) {
      outcomeCode = "PARTIAL_RATE_LIMIT";
      break;
    }

    apiKeysUsed++;
    const remainingCount = repository.batch_size - processedCount;
    const api = new GhApi(repository.org, repository.name, apiKey.gh_username, apiKey.api_key);
    const backfiller = createBackfiller(sql, api);

    try {
      console.log(
        `Running sync for ${repository.org}/${repository.name} with key ${apiKey.sync_api_key_id} for ${remainingCount} PRs${
          nextStartIssueNumber === null ? "" : ` starting at issue ${nextStartIssueNumber}`
        }`,
      );

      const progress = await backfiller.syncPullRequests({
        mode: "LATEST_PULL_REQUESTS",
        count: remainingCount,
        startIssueNumber: nextStartIssueNumber ?? undefined,
      });

      processedCount += progress.processedCount;

      if (progress.interruption) {
        nextStartIssueNumber = progress.nextStartIssueNumber;
        throw progress.rateLimit ?? progress.interruption;
      }

      outcomeCode = "COMPLETE";
      break;
    } catch (error) {
      if (error instanceof RateExceededError) {
        outcomeCode = "PARTIAL_RATE_LIMIT";
        if (error.secondary) {
          console.warn(error.message);
          break;
        }
        exhaustedApiKeys.add(apiKey.sync_api_key_id);
        continue;
      }

      outcomeCode = "PARTIAL_ERROR";
      console.error(`Error during sync for ${repository.org}/${repository.name}:`, error);
      break;
    }
  }

  const summary: SyncCronRunSummary = {
    repository,
    outcomeCode,
    requestedCount: repository.batch_size,
    processedCount,
    apiKeysUsed,
  };

  await syncCronRepository.insertRun({
    syncCronRepositoryId: repository.sync_cron_repository_id,
    outcomeCode: summary.outcomeCode,
    requestedCount: summary.requestedCount,
    processedCount: summary.processedCount,
    apiKeysUsed: summary.apiKeysUsed,
    startedAt,
    completedAt: new Date(),
  });

  return summary;
}

function pickNextApiKey(
  allowedApiKeys: SyncApiKey[],
  exhaustedApiKeys: Set<number>,
): SyncApiKey | null {
  return allowedApiKeys.find((apiKey) => !exhaustedApiKeys.has(apiKey.sync_api_key_id)) ?? null;
}
