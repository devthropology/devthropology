export type SentryMetadataEnv = {
  SENTRY_ENVIRONMENT?: string;
  VITE_SENTRY_ENVIRONMENT?: string;
  SENTRY_RELEASE?: string;
  VITE_SENTRY_RELEASE?: string;
  CF_PAGES_BRANCH?: string;
  CF_PAGES_COMMIT_SHA?: string;
};

// Used with runtime bindings on Pages and only public build metadata in Vite.
export function sentryMetadata(env: SentryMetadataEnv, fallback: "development" | "production") {
  const branch = env.CF_PAGES_BRANCH;
  const environment = branch
    ? branch === "main" || branch === "master"
      ? "production"
      : "preview"
    : fallback;

  return {
    environment: env.SENTRY_ENVIRONMENT || env.VITE_SENTRY_ENVIRONMENT || environment,
    release: env.SENTRY_RELEASE || env.VITE_SENTRY_RELEASE || env.CF_PAGES_COMMIT_SHA || undefined,
  };
}
