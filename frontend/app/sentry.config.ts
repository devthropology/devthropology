// Build-time; Sentry stays disabled when unset.
export const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN || undefined;
export const SENTRY_ENVIRONMENT = import.meta.env.VITE_SENTRY_ENVIRONMENT;
export const SENTRY_RELEASE = import.meta.env.VITE_SENTRY_RELEASE || undefined;

export const TRACES_SAMPLE_RATE = 0.2;
