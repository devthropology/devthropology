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
data** even though preview builds never run migrations.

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

## Optional Aurora migrations

Builds skip migrations by default. To apply pending migrations automatically,
set `AUTO_MIGRATE=true` **only in the production Vercel environment**. Enable
Vercel system environment variables and allow the build to reach the existing
Aurora database with a migration-authorized IAM identity. Leave both
`DATABASE_URL_PG` and `DATABASE_URL_PG_DBMATE` unset. This option uses the
same IAM role and database user as the API; leave it off if your runtime
identity must not have schema privileges.

The backend build runs DBMate before rollout, never on function startup.
Preview, development and custom environments skip this step. Missing settings,
a concurrent migration or a migration failure block the production build.
A failed deployment does **not** undo applied migrations, and the previous
version may still be serving traffic. Keep schema changes backward-compatible.

No scheduler is installed. Arrange any scheduled jobs separately before cutover.
