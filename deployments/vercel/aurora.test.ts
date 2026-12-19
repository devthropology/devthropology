import { existsSync, readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { readApiConfig } from "../../backend/apiConfig.ts";
import * as pools from "../../backend/repository/sqlClient.ts";
import { getEmptyTestDatabase } from "../../backend/testUtils/testDatabase.ts";
import { runCommand } from "../../backend/util/runCommand.ts";
import { auroraCredentials, databaseCredentials } from "./aurora.ts";
import { migrate } from "./migrate.ts";

const { sign, signer, provider } = vi.hoisted(() => ({
  sign: vi.fn(async () => "fixture%2F&+"),
  signer: vi.fn(),
  provider: vi.fn(() => "mock-provider"),
}));
vi.mock("@vercel/oidc-aws-credentials-provider", () => ({ awsCredentialsProvider: provider }));
vi.mock("@aws-sdk/rds-signer", () => ({
  Signer: class {
    constructor(options: unknown) {
      signer(options);
    }
    getAuthToken = sign;
  },
}));
vi.mock("../../backend/util/runCommand.ts", () => ({ runCommand: vi.fn() }));

const env = {
  PG_PGHOST: "db.example.invalid",
  PG_PGPORT: "5433",
  PG_PGUSER: "app@example.invalid",
  PG_PGDATABASE: "analytics",
  PG_AWS_REGION: "us-east-1",
  PG_AWS_ROLE_ARN: "fixture-role",
  PG_RDS_CA_PEM: "-----BEGIN CERTIFICATE-----\\nfixture",
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("leaves ordinary Postgres credentials and explicit database URLs alone", () => {
  expect(databaseCredentials({})).toBeUndefined();
  expect(
    databaseCredentials({ ...env, DATABASE_URL_PG: "postgresql://localhost/local" }),
  ).toBeUndefined();
  expect(provider).not.toHaveBeenCalled();
});

it("requires verified TLS and rejects partial IAM settings without printing their values", async () => {
  await expect(
    auroraCredentials({ ...env, PG_PGPORT: "sensitive", PG_RDS_CA_PEM: undefined }),
  ).rejects.toThrow(/^Missing or invalid Aurora configuration: PG_PGPORT, PG_RDS_CA_PEM$/);
  expect(signer).not.toHaveBeenCalled();
});

it("uses the same IAM identity and CA for API and reporting pools, signing on demand", async () => {
  const database = await databaseCredentials(env);
  if (!database) throw new Error("Expected IAM credentials");
  const api = readApiConfig({ AUTH_PASSWORD_PEPPER: "fixture" }, database);
  expect(api.DATABASE_URL_PG).toBe(
    "postgresql://app%40example.invalid@db.example.invalid:5433/analytics",
  );
  expect(provider).toHaveBeenCalledWith({
    roleArn: env.PG_AWS_ROLE_ARN,
    clientConfig: { region: env.PG_AWS_REGION },
  });
  expect(signer).toHaveBeenCalledWith({
    hostname: env.PG_PGHOST,
    port: 5433,
    region: env.PG_AWS_REGION,
    username: env.PG_PGUSER,
    credentials: "mock-provider",
  });
  const clients = [pools.createSqlClient(api.database), pools.createReportSqlClient(api.database)];
  try {
    for (const client of clients) {
      expect(client.options.ssl).toEqual({ ca: database.ca, rejectUnauthorized: true });
      expect(client.options.user).toBe(env.PG_PGUSER);
    }
    expect(sign).not.toHaveBeenCalled();
    await database.password();
    await database.password();
    expect(sign).toHaveBeenCalledTimes(2);
  } finally {
    await Promise.all(clients.map((client) => client.end()));
  }
});

const production = {
  ...env,
  VERCEL: "1",
  VERCEL_ENV: "production",
  VERCEL_DEPLOYMENT_ID: "fixture",
  AUTO_MIGRATE: "true",
};

it("skips migrations unless explicitly enabled for a Vercel production build", async () => {
  for (const override of [
    { AUTO_MIGRATE: undefined },
    { AUTO_MIGRATE: "false" },
    { VERCEL: undefined },
    { VERCEL_ENV: "preview" },
    { VERCEL_ENV: "development" },
    { VERCEL_TARGET_ENV: "staging" },
  ]) {
    await migrate({ ...production, ...override });
  }
  expect(provider).not.toHaveBeenCalled();
  expect(runCommand).not.toHaveBeenCalled();
});

it("fails closed for an incomplete or ambiguous production target", async () => {
  await expect(migrate({ ...production, VERCEL_DEPLOYMENT_ID: undefined })).rejects.toThrow(
    "hosted",
  );
  await expect(migrate({ ...production, DATABASE_URL_PG_DBMATE: "configured" })).rejects.toThrow(
    "overrides",
  );
  await expect(migrate({ ...production, DATABASE_URL_PG: "configured" })).rejects.toThrow(
    "overrides",
  );
  await expect(migrate({ ...production, PG_PGHOST: undefined })).rejects.toThrow("PG_PGHOST");
  expect(sign).not.toHaveBeenCalled();
  expect(runCommand).not.toHaveBeenCalled();
});

it("locks out concurrent builds, cleans up the CA and redacts DBMate failures", async () => {
  const local = await getEmptyTestDatabase();
  const first = pools.createSqlClient(local);
  const second = pools.createSqlClient(local);
  vi.spyOn(pools, "createSqlClient").mockReturnValueOnce(first).mockReturnValueOnce(second);
  let ca = "";
  vi.mocked(runCommand).mockImplementationOnce(async (_, args, options) => {
    await expect(migrate(production)).rejects.toThrow("Another deployment");
    expect(args).toEqual(["migrate"]);
    const url = new URL(options!.env!.DATABASE_URL);
    expect(decodeURIComponent(url.password)).toBe("fixture%2F&+");
    expect(url.searchParams.get("sslmode")).toBe("verify-full");
    ca = url.searchParams.get("sslrootcert")!;
    expect(readFileSync(ca, "utf8")).toBe(env.PG_RDS_CA_PEM.replace("\\n", "\n"));
    return { code: 1, success: false, signal: null, stdout: "", stderr: "sensitive" };
  });
  await expect(migrate(production)).rejects.toThrow(/^Aurora migration failed \(exit 1\)$/);
  expect(runCommand).toHaveBeenCalledTimes(1);
  expect(sign).toHaveBeenCalledTimes(1);
  expect(existsSync(ca)).toBe(false);
});
