import process, { env } from "node:process";
import { createCli, type CreateUserOptions, type EnhancedStatsOptions } from "./cli/commands.ts";
import {
  createSqlClient,
  type Database,
  type DatabaseCredentials,
  resolveDatabaseUrl,
} from "./repository/sqlClient.ts";
import { PostgresAuthRepository } from "./repository/postgresAuthRepository.ts";
import { AuthenticationIdentityService } from "./services/authenticationIdentityService.ts";
import { loadEnv } from "./util/loadEnv.ts";
import { PostgresBackfillRepository } from "./repository/postgresBackfillRepository.ts";
import { EnhancedStatsBackfiller } from "./backfill/enhancedStatsBackfiller.ts";
import { RepositoryRepository } from "./repository/repositoryRepository.ts";
import { runSyncCron } from "./cron/syncCron.ts";
import { isTransientDatabaseConnectionError } from "./util/isTransientDatabaseConnectionError.ts";
import { sleep } from "./util/sleep.ts";

type AuthContext = {
  identityService: AuthenticationIdentityService;
  cleanup: () => Promise<void>;
};

type EnhancedStatsBackfillContext = {
  backfiller: EnhancedStatsBackfiller;
  repositoryRepository: RepositoryRepository;
  cleanup: () => Promise<void>;
};

function parseRepo(repo: string): { org: string; repoName: string } {
  const [org, repoName] = repo.split("/");
  if (!org || !repoName) {
    console.error("Repository must be provided as org/repo");
    process.exit(1);
  }

  return { org, repoName };
}

function getAuthContext(database: Database): AuthContext {
  const passwordPepper = env.AUTH_PASSWORD_PEPPER;
  if (!passwordPepper) {
    console.error("AUTH_PASSWORD_PEPPER must be provided via environment variable");
    process.exit(1);
  }

  const sql = createSqlClient(database);
  const authRepository = new PostgresAuthRepository(sql);
  const identityService = new AuthenticationIdentityService(authRepository, {
    passwordPepper,
  });

  const cleanup = async () => {
    await Promise.all([authRepository.close(), sql.end({ timeout: 1 })]);
  };

  return { identityService, cleanup };
}

function getEnhancedStatsBackfillContext(database: Database): EnhancedStatsBackfillContext {
  const sql = createSqlClient(database);
  const backfillRepository = new PostgresBackfillRepository(sql);
  const repositoryRepository = new RepositoryRepository(sql);
  const backfiller = new EnhancedStatsBackfiller(backfillRepository);

  const cleanup = async () => {
    await sql.end({ timeout: 1 });
  };

  return { backfiller, repositoryRepository, cleanup };
}

async function createUser(options: CreateUserOptions, database: Database) {
  const { username, password, role, printToken } = options;
  const { identityService, cleanup } = getAuthContext(database);

  try {
    const user = await identityService.createUser(username, password, role);
    console.log(`Created user ${user.username} with role ${user.role}`);

    if (printToken) {
      const login = await identityService.authenticateWithPassword(username, password);
      if (!login) {
        console.error("Unable to authenticate newly created user.");
        process.exit(1);
      }
      console.log(`Bearer token: ${login.token}`);
    }
  } catch (error) {
    console.error("Unable to create user:", error);
    process.exit(1);
  } finally {
    await cleanup();
  }
}

async function enhancedStats(options: EnhancedStatsOptions, database: Database) {
  const { repo, allRepositories } = options;

  if (!repo && !allRepositories) {
    console.error("Provide either --repo org/repo or --all-repositories");
    process.exit(1);
  }

  if (repo && allRepositories) {
    console.error("Use either --repo or --all-repositories, not both");
    process.exit(1);
  }

  const { backfiller, repositoryRepository, cleanup } = getEnhancedStatsBackfillContext(database);
  let exitCode = 0;

  try {
    if (repo) {
      const { org, repoName } = parseRepo(repo);
      await backfiller.backfill(org, repoName);
      return;
    }

    const repositories = await repositoryRepository.getAllRepositories();
    if (repositories.length === 0) {
      console.log("No repositories found in database.");
      return;
    }

    console.log(`Running enhanced PR stats backfill for ${repositories.length} repositories...`);

    const failedRepositories: string[] = [];

    for (const [index, repository] of repositories.entries()) {
      const repoSlug = `${repository.org}/${repository.name}`;
      console.log(`\n[${index + 1}/${repositories.length}] ${repoSlug}`);

      try {
        await backfiller.backfill(repository.org, repository.name);
      } catch (error) {
        failedRepositories.push(repoSlug);
        const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
        console.error(`Failed enhanced PR stats backfill for ${repoSlug}`);
        console.error(message);
      }
    }

    console.log(
      `Enhanced PR stats batch backfill complete: succeeded=${
        repositories.length - failedRepositories.length
      } failed=${failedRepositories.length}`,
    );

    if (failedRepositories.length > 0) {
      console.error(`Failed repositories: ${failedRepositories.join(", ")}`);
      exitCode = 1;
    }
  } finally {
    await cleanup();
  }

  if (exitCode !== 0) {
    process.exit(exitCode);
  }
}

async function syncCron(database: Database) {
  const sql = createSqlClient(database);
  let exitCode = 0;
  const maxAttempts = 4;

  try {
    let summaries = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        summaries = await runSyncCron(sql);
        break;
      } catch (error) {
        const hasAttemptsRemaining = attempt < maxAttempts;

        if (!isTransientDatabaseConnectionError(error) || !hasAttemptsRemaining) {
          throw error;
        }

        const backoffMs = attempt * 1000 + Math.round(Math.random() * 250);
        console.warn(
          `Database not ready for sync-cron (attempt ${attempt}/${maxAttempts}); retrying in ${backoffMs}ms...`,
        );
        await sleep(backoffMs);
      }
    }

    if (summaries === null) {
      throw new Error("Sync cron did not produce a result after retries");
    }

    for (const summary of summaries) {
      console.log(
        `${summary.repository.org}/${summary.repository.name}: ${summary.outcomeCode} processed=${summary.processedCount}/${summary.requestedCount} apiKeysUsed=${summary.apiKeysUsed}`,
      );
    }
  } catch (error) {
    exitCode = 1;
    console.error("Sync cron failed:", error);
  } finally {
    await sql.end({ timeout: 1 });
  }

  if (exitCode !== 0) {
    process.exit(exitCode);
  }
}

export async function runCli(getCredentials?: () => Promise<DatabaseCredentials> | undefined) {
  async function target(override?: string): Promise<Database> {
    const url = resolveDatabaseUrl(env, override);
    if (url) return url;
    const credentials = override === undefined && (await getCredentials?.());
    if (credentials) return credentials;
    console.error("DATABASE_URL_PG or a command-specific --databaseUrl is required");
    process.exit(1);
  }

  await createCli({
    createUser: async (options) => createUser(options, await target()),
    enhancedStats: async (options) => enhancedStats(options, await target(options.databaseUrl)),
    syncCron: async (options) => syncCron(await target(options.databaseUrl)),
  }).parseAsync();
}

if (import.meta.main) {
  await loadEnv();
  await runCli();
}
