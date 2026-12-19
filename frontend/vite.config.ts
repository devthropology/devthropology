import { reactRouter } from "@react-router/dev/vite";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { defineConfig, loadEnv } from "vite";
import { z } from "zod";
import { backendApiPlugin } from "./backendApiPlugin.ts";
import { sentryMetadata } from "./sentryMetadata.ts";

export default defineConfig(({ command, mode }) => {
  const runtime = z
    .enum(["cloudflare", "node"])
    .default("cloudflare")
    .parse(process.env.FRONTEND_RUNTIME);
  const authToken = process.env.SENTRY_AUTH_TOKEN;
  const publicEnv = loadEnv(mode, import.meta.dirname, ["VITE_", "CF_PAGES_"]);
  const metadata = sentryMetadata(publicEnv, command === "serve" ? "development" : "production");

  return {
    plugins: [
      reactRouter(),
      backendApiPlugin(command, publicEnv, runtime),
      sentryVitePlugin({
        org: "devthropology",
        project: "javascript-remix",
        authToken,
        release: { name: process.env.SENTRY_RELEASE || metadata.release },
        sourcemaps: {
          filesToDeleteAfterUpload: ["./build/client/**/*.map", "./build/server/**/*.map"],
        },
        disable: !authToken,
      }),
    ],
    define: {
      "import.meta.env.VITE_SENTRY_ENVIRONMENT": JSON.stringify(metadata.environment),
      "import.meta.env.VITE_SENTRY_RELEASE": JSON.stringify(metadata.release),
    },
    build: {
      sourcemap: authToken ? "hidden" : false,
    },
    resolve: {
      tsconfigPaths: true,
      dedupe: ["zod"],
    },
    // Resolve React Aria's mixed ESM/CJS exports at build time instead of on the Node host.
    ssr:
      runtime === "node"
        ? {
            noExternal: [
              /^react-aria/,
              /^react-stately/,
              /^@react-aria\//,
              /^@react-stately\//,
              /^@internationalized\//,
            ],
          }
        : undefined,
    server: {
      watch: { ignored: ["**/*.timestamp-*.mjs"] },
    },
  };
});
