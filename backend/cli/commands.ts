import { Command } from "commander";

export interface CreateUserOptions {
  username: string;
  password: string;
  role: string;
  printToken?: boolean;
}

export interface EnhancedStatsOptions {
  repo?: string;
  allRepositories?: boolean;
  databaseUrl?: string;
}

export interface CliActions {
  createUser: (options: CreateUserOptions) => Promise<void>;
  enhancedStats: (options: EnhancedStatsOptions) => Promise<void>;
  syncCron: (options: { databaseUrl?: string }) => Promise<void>;
}

/** Parsing is separate from database/GitHub actions so CLI contracts are testable. */
export function createCli(actions: CliActions): Command {
  const root = new Command("gh-track").version("0.0.1");
  root
    .command("auth")
    .description("Authentication helpers")
    .command("create-user")
    .description("Create a local auth user")
    .requiredOption("-u, --username <username>", "Username to create")
    .requiredOption("-p, --password <password>", "Password for the user")
    .option("-r, --role <role>", "Role for the user", "admin")
    .option("--print-token", "Print bearer token after creation (local/dev use only)")
    .action((options: CreateUserOptions) => actions.createUser(options));

  root
    .command("backfill-enhanced-pr-stats")
    .description("Backfill enhanced PR stats from stored PostgreSQL data")
    .option("-r, --repo <repo>", "Repository name including org")
    .option("--all-repositories", "Run sequentially for every repository in the database")
    .option(
      "-d, --databaseUrl <url>",
      "PostgreSQL connection string (defaults to env DATABASE_URL_PG)",
    )
    .action((options: EnhancedStatsOptions, command: Command) => {
      if (!options.repo && !options.allRepositories) {
        command.error("Provide either --repo org/repo or --all-repositories");
      }
      if (options.repo && options.allRepositories) {
        command.error("Use either --repo or --all-repositories, not both");
      }
      return actions.enhancedStats(options);
    });

  root
    .command("sync-cron")
    .description("Run the repository sync cron using configured cron tables")
    .option(
      "-d, --databaseUrl <url>",
      "PostgreSQL connection string (defaults to env DATABASE_URL_PG)",
    )
    .action((options: { databaseUrl?: string }) => actions.syncCron(options));
  return root;
}
