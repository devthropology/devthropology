import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBinary } from "dbmate";
import { createSqlClient, type DatabaseCredentials } from "../../backend/repository/sqlClient.ts";
import { runCommand } from "../../backend/util/runCommand.ts";
import { auroraCredentials } from "./aurora.ts";

// Only the Vercel backend build invokes this. Never migrate on function startup.
export async function migrate(env: NodeJS.ProcessEnv) {
  if (
    env.AUTO_MIGRATE !== "true" ||
    env.VERCEL !== "1" ||
    env.VERCEL_ENV !== "production" ||
    (env.VERCEL_TARGET_ENV && env.VERCEL_TARGET_ENV !== "production")
  ) {
    console.log("Skipping Aurora migrations");
    return;
  }
  if (!env.VERCEL_DEPLOYMENT_ID) {
    throw new Error("AUTO_MIGRATE requires a hosted Vercel deployment");
  }
  if (env.DATABASE_URL_PG || env.DATABASE_URL_PG_DBMATE) {
    throw new Error("AUTO_MIGRATE is only supported for Aurora IAM without Postgres URL overrides");
  }

  const database = await auroraCredentials(env);
  const sql = createSqlClient(database);
  try {
    // Hold the lock on a separate connection for the lifetime of the DBMate process.
    await sql.begin(async (tx) => {
      const [lock] =
        await tx`SELECT pg_try_advisory_xact_lock(hashtext('devthropology.migrations')) AS acquired`;
      if (!lock.acquired) throw new Error("Another deployment is running migrations");
      await applyMigrations(database);
    });
  } finally {
    await sql.end();
  }
}

async function applyMigrations(database: DatabaseCredentials) {
  const dir = await mkdtemp(join(tmpdir(), "dbmate-"));
  try {
    const ca = join(dir, "ca.pem");
    await writeFile(ca, database.ca, { mode: 0o600 });
    const url = new URL(database.url);
    // Preserve percent escapes inside the signed token across URL decoding.
    url.password = encodeURIComponent(await database.password());
    url.searchParams.set("sslmode", "verify-full");
    url.searchParams.set("sslrootcert", ca);
    const result = await runCommand(resolveBinary(), ["migrate"], {
      env: {
        DATABASE_URL: url.href,
        DBMATE_NO_DUMP_SCHEMA: "1",
        DBMATE_MIGRATIONS_DIR: fileURLToPath(
          new URL("../../backend/schema_migrations/postgres/", import.meta.url),
        ),
      },
    });
    // DBMate diagnostics can contain the signed connection string.
    if (!result.success) throw new Error(`Aurora migration failed (exit ${result.code})`);
    console.log("Aurora migrations complete");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) await migrate(process.env);
