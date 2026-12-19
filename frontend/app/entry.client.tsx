import { HydratedRouter } from "react-router/dom";
import {
  createRoutesFromChildren,
  matchRoutes,
  useLocation,
  useNavigationType,
} from "react-router";
import { startTransition, StrictMode, useEffect } from "react";
import { hydrateRoot } from "react-dom/client";
import {
  SENTRY_DSN,
  SENTRY_ENVIRONMENT,
  SENTRY_RELEASE,
  TRACES_SAMPLE_RATE,
} from "./sentry.config";

if (SENTRY_DSN) {
  void import("./utils/browserSentry")
    .then((Sentry) => {
      Sentry.init({
        dsn: SENTRY_DSN,
        enabled: true,
        sendDefaultPii: true,

        integrations: [
          Sentry.reactRouterV7BrowserTracingIntegration({
            useEffect,
            useLocation,
            useNavigationType,
            createRoutesFromChildren,
            matchRoutes,
          }),
          Sentry.consoleLoggingIntegration({
            levels: ["error", "warn"],
          }),
        ],

        tracesSampleRate: TRACES_SAMPLE_RATE,

        tracePropagationTargets: ["localhost", import.meta.env.VITE_BACKEND_API_URL].filter(
          (target): target is string => Boolean(target),
        ),

        environment: SENTRY_ENVIRONMENT,
        release: SENTRY_RELEASE,

        enableLogs: true,
      });
    })
    .catch((error) => {
      console.error("Failed to initialize Sentry:", error);
    });
}

startTransition(() => {
  hydrateRoot(
    document,
    <StrictMode>
      <HydratedRouter />
    </StrictMode>,
  );
});
