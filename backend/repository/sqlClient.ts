import { env } from "node:process";
import postgres from "postgres";

export type SqlClient = ReturnType<typeof postgres>;

// CLI overrides take precedence. DBMate has its own, separate migration URL.
export function resolveDatabaseUrl(environment: NodeJS.ProcessEnv, override?: string) {
  return override ?? environment.DATABASE_URL_PG;
}

type PoolOptions = {
  max: number;
  idle_timeout: number;
  max_lifetime: number;
  connect_timeout: number;
};

const DEFAULT_OPTIONS: PoolOptions = {
  max: 10,
  idle_timeout: 30,
  max_lifetime: 60 * 10,
  connect_timeout: 3,
};

// The host can supply a fresh password for every physical connection.
export type DatabaseCredentials = {
  url: string;
  password: () => Promise<string>;
  ca: string;
};

export type Database = string | DatabaseCredentials;

function parseEnvInt(name: string, fallback: number): number {
  const raw = env[name];
  if (!raw) return fallback;

  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function resolvePoolOptions(): PoolOptions {
  return {
    max: parseEnvInt("PG_POOL_MAX", DEFAULT_OPTIONS.max),
    idle_timeout: parseEnvInt("PG_POOL_IDLE_TIMEOUT", DEFAULT_OPTIONS.idle_timeout),
    max_lifetime: parseEnvInt("PG_POOL_MAX_LIFETIME", DEFAULT_OPTIONS.max_lifetime),
    connect_timeout: parseEnvInt("PG_CONNECT_TIMEOUT", DEFAULT_OPTIONS.connect_timeout),
  };
}

function resolveReportPoolOptions(): PoolOptions {
  const defaults = resolvePoolOptions();
  return {
    max: parseEnvInt("PG_REPORT_POOL_MAX", defaults.max),
    idle_timeout: parseEnvInt("PG_REPORT_POOL_IDLE_TIMEOUT", defaults.idle_timeout),
    max_lifetime: parseEnvInt("PG_REPORT_POOL_MAX_LIFETIME", defaults.max_lifetime),
    connect_timeout: parseEnvInt("PG_REPORT_CONNECT_TIMEOUT", defaults.connect_timeout),
  };
}

function formatConnectionInfo(connectionString: string): string {
  try {
    const url = new URL(connectionString);
    const db = url.pathname.replace(/^\//, "") || "(default)";
    const host = url.hostname || "localhost";
    const port = url.port || "(default)";
    return `${url.protocol}//${host}:${port}/${db}`;
  } catch {
    return "[invalid-connection-string]";
  }
}

function logPoolCreation(connectionString: string, options: PoolOptions, label: string) {
  console.log(
    `sqlclient: ${label} pool created for ${formatConnectionInfo(
      connectionString,
    )} max=${options.max} idle_timeout=${options.idle_timeout}s max_lifetime=${options.max_lifetime}s connect_timeout=${options.connect_timeout}s`,
  );
}

function createPool(database: Database, options: PoolOptions, label: string): SqlClient {
  const url = typeof database === "string" ? database : database.url;
  logPoolCreation(url, options, label);
  if (typeof database === "string") return postgres(url, options);
  return postgres(url, {
    ...options,
    password: database.password,
    ssl: { ca: database.ca, rejectUnauthorized: true },
  });
}

export function createSqlClient(
  database: Database,
  label: "standalone" | "shared" = "standalone",
): SqlClient {
  return createPool(database, resolvePoolOptions(), label);
}

export function createReportSqlClient(database: Database): SqlClient {
  return createPool(database, resolveReportPoolOptions(), "report");
}
