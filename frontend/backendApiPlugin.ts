import type { ConfigEnv, Plugin } from "vite";
import { z } from "zod";

const port = z.coerce.number().int().min(1).max(65535);
const apiBase = z.string().refine((value) => {
  const url = URL.parse(value);
  return (
    url &&
    /^https?:$/.test(url.protocol) &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash
  );
});

function resolveApiUrl(env: Record<string, string>, dev: boolean): string | undefined {
  const configured = env.VITE_BACKEND_API_URL?.trim();
  if (!configured) {
    if (!dev) return undefined;
    return `http://localhost:${port.parse(env.VITE_BACKEND_PORT || 8000)}`;
  }

  const result = apiBase.safeParse(configured);
  if (!result.success) {
    throw new Error(
      "VITE_BACKEND_API_URL must be an HTTP(S) base URL without credentials, query or fragment",
    );
  }
  return result.data.replace(/\/+$/, "");
}

// Local dev and Pages use one public API URL for both the browser and SSR.
export function backendApiPlugin(command: ConfigEnv["command"], env: Record<string, string>) {
  const dev = command === "serve";
  const apiUrl = resolveApiUrl(env, dev);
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
              proxy: { "/api": { target: apiUrl, changeOrigin: true, secure: false } },
            }
          : undefined,
      };
    },
    buildStart() {
      if (!apiUrl) throw new Error("VITE_BACKEND_API_URL must be set for Cloudflare builds");
    },
  } satisfies Plugin;
}
