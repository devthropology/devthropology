# Vercel Services

Use a separate Vercel project per installation. Set its root to the repository
root (not this directory) and use Node 26. The root [vercel.json](../../vercel.json)
builds the frontend with `pnpm run build:node`, routes `/api/*` to this Hono
entrypoint and sends everything else to React Router. Vercel supplies the
private `BACKEND_API_URL` binding to SSR. Don't put it in `VITE_*`.

The API initializes once per warm function instance. Its caches are local to
that instance, not shared across requests on different instances. Don't rely
on an external user or data change being visible immediately in every instance.

## Configure the project

Set `SESSION_SECRET` for SSR and `AUTH_PASSWORD_PEPPER` for the API. Preserve
the existing values when moving an installation. Configure GitHub credentials
and callback URLs as needed (see [setup](../../README.md)). Keep preview data,
roles and secrets separate from production. **Previews can write application
data** even though builds never run migrations.

Choose one database configuration:

- **Standard Postgres:** set `DATABASE_URL_PG`. This takes precedence over
  Aurora settings. Keep using the root `pnpm db:migrate` with the separate
  `DATABASE_URL_PG_DBMATE` for migrations.
- **Aurora PostgreSQL with IAM:** leave `DATABASE_URL_PG` unset. Configure the
  [AWS integration and OIDC role](https://vercel.com/docs/oidc/aws) with the
  `PG_` prefix. The adapter reads `PG_PGHOST`, `PG_PGPORT` (default 5432),
  `PG_PGDATABASE`, `PG_PGUSER`, `PG_AWS_REGION` and `PG_AWS_ROLE_ARN`. The
  database must be reachable and the role must allow `rds-db:connect` for
  that user. Limit OIDC trust to the intended project and environment.

  Set `PG_RDS_CA_PEM` to the contents of the **regional** [Amazon RDS CA bundle](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html#UsingWithRDS.SSL.CertificatesAllRegions).
  Both multiline PEM and literal `\n` separators work. The adapter verifies
  the server certificate and hostname; `PG_PGSSLMODE` cannot disable this.
  It signs a new password per connection, not once per function instance.

## Operator commands

Run from the repository root with the target variables exported in a trusted
shell. These commands don't load the root `.env`. IAM requires a valid Vercel
OIDC identity trusted by the target role, including when running locally.

- User provisioning: `pnpm --filter @devthropology/vercel run cli auth create-user --help`.
  The same CLI supports the existing sync and backfill commands. An explicit
  `--databaseUrl` on commands that support it always overrides IAM.
- **Aurora migrations:** after verifying the target, use a migration-authorized
  identity and run `pnpm --filter @devthropology/vercel run db:migrate:iam`.
  This runs DBMate against the existing database only, using the same schema
  directory as the root command. It refuses non-production Vercel environments
  and configurations with either standard database URL set.

No scheduler is installed. If replacing a deployment that defines Vercel cron
jobs or runs migrations at build time, arrange those operations separately
before cutover. Do not run two schedulers against the same database.
