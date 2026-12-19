import { z } from "zod";
import type { DatabaseCredentials } from "../../backend/repository/sqlClient.ts";

// The Marketplace integration can prefix its variables with PG_. Keep this
// adapter independent of any S3 credentials the API uses for archives.
const aurora = z.object({
  PG_PGHOST: z.hostname(),
  PG_PGPORT: z.coerce.number().int().min(1).max(65535).default(5432),
  PG_PGDATABASE: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  PG_PGUSER: z.string().min(1),
  PG_AWS_REGION: z.string().min(1),
  PG_AWS_ROLE_ARN: z.string().min(1),
  PG_RDS_CA_PEM: z.string().includes("-----BEGIN CERTIFICATE-----"),
});

export async function auroraCredentials(env: NodeJS.ProcessEnv): Promise<DatabaseCredentials> {
  const result = aurora.safeParse(env);
  if (!result.success) {
    const keys = result.error.issues.map((issue) => issue.path[0]);
    throw new Error(`Missing or invalid Aurora configuration: ${keys.join(", ")}`);
  }

  const config = result.data;
  const hostname = config.PG_PGHOST;
  const port = config.PG_PGPORT;
  const username = config.PG_PGUSER;
  const region = config.PG_AWS_REGION;
  const url = new URL(`postgresql://${hostname}:${port}/${config.PG_PGDATABASE}`);
  url.username = encodeURIComponent(username);

  const { Signer } = await import("@aws-sdk/rds-signer");
  const { awsCredentialsProvider } = await import("@vercel/oidc-aws-credentials-provider");
  const signer = new Signer({
    hostname,
    port,
    username,
    region,
    credentials: awsCredentialsProvider({
      roleArn: config.PG_AWS_ROLE_ARN,
      clientConfig: { region },
    }),
  });

  return {
    url: url.href,
    ca: config.PG_RDS_CA_PEM.replaceAll("\\n", "\n"),
    password: () => signer.getAuthToken(),
  };
}

// An explicit Postgres URL always selects the normal API/CLI connection path.
export function databaseCredentials(env: NodeJS.ProcessEnv) {
  if (env.DATABASE_URL_PG || !env.PG_PGHOST) return undefined;
  return auroraCredentials(env);
}
