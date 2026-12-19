import type { CaptureContext } from "@sentry/core";
import { SENTRY_DSN } from "../sentry.config";

type SentryCaptureModule = {
  captureException: (error: unknown, context?: CaptureContext) => string;
};

let sentryModulePromise: Promise<SentryCaptureModule> | undefined;

function isRouteErrorResponseLike(error: unknown): error is { status: number } {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof (error as { status?: unknown }).status === "number"
  );
}

export function isIgnorableRouteError(error: unknown): boolean {
  if (isRouteErrorResponseLike(error) && error.status === 404) {
    return true;
  }

  if (!(error instanceof Error)) {
    return false;
  }

  return (
    error.message.startsWith("No route matches URL ") ||
    error.message.startsWith("No routes matched location ")
  );
}

// The host initializes its own SDK (e.g. Pages middleware). Core uses that
// SDK's active scope and is inert when there's no client.
async function resolveSentryModule(): Promise<SentryCaptureModule> {
  return import.meta.env.SSR ? import("@sentry/core") : import("./browserSentry");
}

function loadSentryModule(): Promise<SentryCaptureModule> {
  if (!sentryModulePromise) {
    sentryModulePromise = resolveSentryModule();
  }

  return sentryModulePromise;
}

export function captureException(error: unknown, context?: CaptureContext): void {
  if ((!import.meta.env.SSR && !SENTRY_DSN) || isIgnorableRouteError(error)) {
    return;
  }

  void loadSentryModule()
    .then((Sentry) => {
      Sentry.captureException(error, context);
    })
    .catch((captureError) => {
      console.error("[sentry] Failed to capture exception", captureError);
    });
}
