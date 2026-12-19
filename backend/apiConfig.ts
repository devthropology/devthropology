import { z } from "zod";
import { resolveDatabaseUrl } from "./repository/sqlClient.ts";

const apiConfig = z.object({
  DATABASE_URL_PG: z.url({ protocol: /^postgres(ql)?$/ }),
  AUTH_PASSWORD_PEPPER: z.string().regex(/\S/),
  port: z.coerce.number().int().min(1).max(65535),
});

export type ApiConfig = z.infer<typeof apiConfig>;

// Only the HTTP API needs all of these. CLI commands validate their own inputs.
export function readApiConfig(env: NodeJS.ProcessEnv): ApiConfig {
  const portName = env.BACKEND_PORT ? "BACKEND_PORT" : "PORT";
  const result = apiConfig.safeParse({
    DATABASE_URL_PG: resolveDatabaseUrl(env),
    AUTH_PASSWORD_PEPPER: env.AUTH_PASSWORD_PEPPER,
    port: env[portName] || 8000,
  });
  if (!result.success) {
    // Zod errors may contain input values. Only report the affected keys.
    const keys = result.error.issues.map(({ path }) => (path[0] === "port" ? portName : path[0]));
    throw new Error(`Missing or invalid API configuration: ${[...new Set(keys)].join(", ")}`);
  }
  return result.data;
}
