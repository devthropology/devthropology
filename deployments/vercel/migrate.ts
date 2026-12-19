import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBinary } from "dbmate";
import { runCommand } from "../../backend/util/runCommand.ts";
import { auroraCredentials } from "./aurora.ts";

// Explicit operator command only. Never run this as a package build hook.
export async function migrate(env: NodeJS.ProcessEnv) {
  if (env.VERCEL_ENV && env.VERCEL_ENV !== "production") {
    throw new Error("Aurora migrations are disabled in non-production Vercel environments");
  }
  if (env.DATABASE_URL_PG || env.DATABASE_URL_PG_DBMATE) {
    throw new Error("Use the root db:migrate command for a configured Postgres URL");
  }
  const database = await auroraCredentials(env);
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
