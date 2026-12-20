import type { ConfigEnv, Plugin } from "vite";
import { z } from "zod";
import { parseApiBase } from "./apiBase.ts";

const port = z.coerce.number().int().min(1).max(65535);

function resolveApiUrl(env: Record<string, string>, dev: boolean): string | undefined {
  const configured = env.VITE_BACKEND_API_URL?.trim();
  if (!configured) {
    if (!dev) return undefined;
    return `http://localhost:${port.parse(env.VITE_BACKEND_PORT || 8000)}`;
  }

  return parseApiBase(configured, "VITE_BACKEND_API_URL");
}

export function backendApiPlugin(
  command: ConfigEnv["command"],
  env: Record<string, string>,
  runtime: "cloudflare" | "node" = "cloudflare",
) {
  const dev = command === "serve";
  // Node builds route /api on the browser's origin. Only SSR gets a private runtime URL.
  const sameOrigin = !dev && runtime === "node";
  const apiUrl = sameOrigin ? "" : resolveApiUrl(env, dev);
  return {
    name: "backend-api",
    // Router typegen resolves the build config, then starts an internal dev server.
    apply: command,
    config() {
      return {
        define: { "import.meta.env.VITE_BACKEND_API_URL": JSON.stringify(apiUrl) },
        server: dev
          ? {
              port: env.VITE_FRONTEND_PORT ? port.parse(env.VITE_FRONTEND_PORT) : undefined,
              // Vite matches prefixes: "/api" would also intercept /apiBase.ts and break hydration.
              proxy: { "/api/": { target: apiUrl, changeOrigin: true, secure: false } },
            }
          : undefined,
      };
    },
    buildStart() {
      if (!sameOrigin && !apiUrl)
        throw new Error("VITE_BACKEND_API_URL must be set for Cloudflare builds");
    },
  } satisfies Plugin;
}
