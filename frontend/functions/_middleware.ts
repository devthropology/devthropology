import * as Sentry from "@sentry/cloudflare";
import { sentryMetadata, type SentryMetadataEnv } from "../sentryMetadata";

type SentryBindings = SentryMetadataEnv & {
  SENTRY_DSN?: string;
  VITE_SENTRY_DSN?: string;
  SENTRY_TRACES_SAMPLE_RATE?: string;
};

function getTracesSampleRate(rawValue: string | undefined): number {
  const parsedValue = rawValue ? Number(rawValue) : Number.NaN;
  return Number.isFinite(parsedValue) ? parsedValue : 0.2;
}

export const onRequest = [
  Sentry.sentryPagesPlugin<SentryBindings>((context) => {
    // Sentry stays disabled when no DSN is configured.
    const dsn = context.env.SENTRY_DSN || context.env.VITE_SENTRY_DSN || undefined;

    return {
      dsn,
      enabled: Boolean(dsn),
      ...sentryMetadata(context.env, "development"),
      tracesSampleRate: getTracesSampleRate(context.env.SENTRY_TRACES_SAMPLE_RATE),
      sendDefaultPii: true,
      enableLogs: true,
      integrations: [Sentry.consoleLoggingIntegration({ levels: ["error", "warn"] })],
    };
  }),
];
