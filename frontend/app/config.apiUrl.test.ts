import { describe, expect, it } from "vitest";
import { backendApiPlugin } from "../backendApiPlugin";

describe("frontend API URL", () => {
  const key = "import.meta.env.VITE_BACKEND_API_URL";

  it("uses the same local API for the app and proxy", () => {
    const defaults = backendApiPlugin("serve", {}).config();
    expect(defaults.define[key]).toBe(JSON.stringify("http://localhost:8000"));
    const config = backendApiPlugin("serve", {
      VITE_BACKEND_PORT: "8003",
      VITE_FRONTEND_PORT: "3003",
    }).config();
    expect(config.define[key]).toBe(JSON.stringify("http://localhost:8003"));
    expect(config.server?.port).toBe(3003);
    expect(config.server?.proxy["/api"].target).toBe("http://localhost:8003");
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
