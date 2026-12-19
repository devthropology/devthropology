// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.doUnmock("./browserSentry");
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([false, true])(
  "loads the browser SDK only when configured (enabled=%s)",
  async (enabled) => {
    vi.stubEnv("SSR", false);
    vi.stubEnv("VITE_SENTRY_DSN", enabled ? "configured" : "");
    const capture = vi.fn();
    const load = vi.fn(() => ({ captureException: capture }));
    vi.doMock("./browserSentry", load);
    const { captureException } = await import("./sentry");
    const error = new Error("unexpected");
    captureException(error);
    await vi.dynamicImportSettled();
    expect(load).toHaveBeenCalledTimes(enabled ? 1 : 0);
    expect(capture).toHaveBeenCalledTimes(enabled ? 1 : 0);
  },
);
