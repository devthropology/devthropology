import { afterEach, describe, expect, it, vi } from "vitest";
import { apiBase } from "./config";
import { backendApiPlugin } from "../backendApiPlugin";

describe("frontend API URL", () => {
  const key = "import.meta.env.VITE_BACKEND_API_URL";

  afterEach(() => vi.unstubAllEnvs());

  it("builds for a same-origin browser without reading a private service binding", () => {
    const plugin = backendApiPlugin("build", {}, "node");
    plugin.buildStart();
    expect(plugin.config().define[key]).toBe(JSON.stringify(""));

    vi.stubEnv("VITE_BACKEND_API_URL", "");
    vi.stubEnv("BACKEND_API_URL", "http://private.test");
    vi.stubEnv("SSR", false);
    expect(apiBase()).toBe(window.location.origin);
  });

  it("resolves the private API only when SSR needs it, never falling back to localhost", () => {
    vi.stubEnv("VITE_BACKEND_API_URL", "");
    vi.stubEnv("SSR", true);
    vi.stubEnv("BACKEND_API_URL", undefined);
    expect(() => apiBase()).toThrow(/^BACKEND_API_URL must/);
    vi.stubEnv("BACKEND_API_URL", "https://user:password@private.test");
    expect(() => apiBase()).toThrow(
      /^BACKEND_API_URL must be an HTTP\(S\) base URL without credentials, query or fragment$/,
    );
    vi.stubEnv("BACKEND_API_URL", "https://private.test/base///");
    expect(apiBase()).toBe("https://private.test/base");
  });

  it.each([false, true])("keeps Pages and dev on their configured public URL (SSR=%s)", (ssr) => {
    vi.stubEnv("SSR", ssr);
    vi.stubEnv("VITE_BACKEND_API_URL", "https://api.example.com");
    vi.stubEnv("BACKEND_API_URL", "https://private.test");
    expect(apiBase()).toBe("https://api.example.com");
  });

  it("uses the same local API for the app and proxy", () => {
    const defaults = backendApiPlugin("serve", {}).config();
    expect(defaults.define[key]).toBe(JSON.stringify("http://localhost:8000"));
    const config = backendApiPlugin("serve", {
      VITE_BACKEND_PORT: "8003",
      VITE_FRONTEND_PORT: "3003",
    }).config();
    expect(config.define[key]).toBe(JSON.stringify("http://localhost:8003"));
    expect(config.server?.port).toBe(3003);
    const proxy = config.server!.proxy;
    expect(proxy["/api/"].target).toBe("http://localhost:8003");
    expect(Object.keys(proxy).some((prefix) => "/apiBase.ts".startsWith(prefix))).toBe(false);
  });

  it.each(["serve", "build"] as const)("prefers and normalizes the API base for %s", (command) => {
    const config = backendApiPlugin(command, {
      VITE_BACKEND_PORT: "8003",
      VITE_BACKEND_API_URL: "https://api.example.com///",
    }).config();
    expect(config.define[key]).toBe(JSON.stringify("https://api.example.com"));
  });

  it("allows typegen without a URL but never falls back to localhost in a Pages build", () => {
    const plugin = backendApiPlugin("build", { VITE_BACKEND_PORT: "8003" });
    expect(plugin.config().define[key]).toBeUndefined();
    expect(() => plugin.buildStart()).toThrow("VITE_BACKEND_API_URL must be set");
  });

  it.each(["not a URL", "file:///tmp", "https://api.example.com?foo=bar"])(
    "rejects invalid API base %s",
    (url) => {
      expect(() => backendApiPlugin("build", { VITE_BACKEND_API_URL: url })).toThrow(
        "VITE_BACKEND_API_URL",
      );
    },
  );
});
