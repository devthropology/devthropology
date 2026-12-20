// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import viteConfig from "../vite.config";
import { sentryMetadata } from "../sentryMetadata";

vi.mock("@react-router/dev/vite", () => ({ reactRouter: () => ({ name: "router" }) }));
vi.mock("@sentry/vite-plugin", () => ({
  sentryVitePlugin: vi.fn(() => ({ name: "sentry" })),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("VITE_BACKEND_API_URL", "https://api.example.com");
});
afterEach(() => vi.unstubAllEnvs());

it("cleans source maps from the Pages build after upload", () => {
  vi.stubEnv("SENTRY_AUTH_TOKEN", "test-only-not-a-real-token");
  const config = viteConfig({ command: "build", mode: "production" });
  expect(config.build?.sourcemap).toBe("hidden");
  expect(
    vi.mocked(sentryVitePlugin).mock.calls[0][0]?.sourcemaps?.filesToDeleteAfterUpload,
  ).toEqual(["./build/client/**/*.map", "./build/server/**/*.map"]);
});

it("does not generate source maps without an upload token", () => {
  vi.stubEnv("SENTRY_AUTH_TOKEN", "");
  const config = viteConfig({ command: "build", mode: "production" });
  expect(config.build?.sourcemap).toBe(false);
  expect(vi.mocked(sentryVitePlugin).mock.calls[0][0]?.disable).toBe(true);
});

it("prefers explicit runtime settings over public Pages defaults", () => {
  expect(
    sentryMetadata(
      {
        CF_PAGES_BRANCH: "main",
        VITE_SENTRY_RELEASE: "public",
        SENTRY_RELEASE: "private",
        SENTRY_ENVIRONMENT: "staging",
      },
      "development",
    ),
  ).toEqual({ environment: "staging", release: "private" });
});

it("uses Pages metadata for browser errors and uploads without exposing server overrides", () => {
  vi.stubEnv("CF_PAGES_BRANCH", "feature");
  vi.stubEnv("CF_PAGES_COMMIT_SHA", "preview-hash");
  vi.stubEnv("SENTRY_ENVIRONMENT", "server-only");
  vi.stubEnv("SENTRY_RELEASE", "");
  vi.stubEnv("VITE_SENTRY_ENVIRONMENT", "");
  vi.stubEnv("VITE_SENTRY_RELEASE", "");
  const config = viteConfig({ command: "build", mode: "production" });
  expect(config.define).toMatchObject({
    "import.meta.env.VITE_SENTRY_ENVIRONMENT": JSON.stringify("preview"),
    "import.meta.env.VITE_SENTRY_RELEASE": JSON.stringify("preview-hash"),
  });
  expect(vi.mocked(sentryVitePlugin).mock.calls[0][0]?.release?.name).toBe("preview-hash");
});
