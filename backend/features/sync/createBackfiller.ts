import type { GhApi } from "../../api/ghApi.ts";
import { Backfiller, type BackfillLogEvent } from "../../backfill/backfiller.ts";
import { PostgresComputedUserMetricsRepository } from "../../repository/postgresComputedUserMetricsRepository.ts";
import { PostgresRepository } from "../../repository/postgresRepository.ts";
import { PostgresUserRelationshipRepository } from "../../repository/postgresUserRelationshipRepository.ts";
import type { SqlClient } from "../../repository/sqlClient.ts";
import { UserRelationshipService } from "../../services/userRelationshipService.ts";
import { githubArchiveFromEnv } from "../githubArchive/githubArchiveService.ts";
import { RepositoryContributorsRepository } from "../repositoryContributors/repositoryContributorsRepository.ts";
import { PostgresTeamRepository } from "../teams/teamsRepository.ts";
import { TrendsRepository } from "../trends/trendsRepository.ts";

// Credentials are selected by the caller. Only the SQL pool is shared between runs.
export function createBackfiller(
  sql: SqlClient,
  api: GhApi,
  onLog?: (event: BackfillLogEvent) => void,
): Backfiller {
  const repository = new PostgresRepository(api.owner, api.repo, sql);
  return new Backfiller(api, repository, {
    onLog,
    archive: githubArchiveFromEnv({ owner: api.owner, name: api.repo }),
    computedUserMetricsRepository: new PostgresComputedUserMetricsRepository(sql),
    userRelationshipService: new UserRelationshipService(
      new PostgresUserRelationshipRepository(sql),
    ),
    teamRepository: new PostgresTeamRepository(sql),
    trendsRepository: new TrendsRepository(sql),
    repositoryContributorsRepository: new RepositoryContributorsRepository(sql),
  });
}
