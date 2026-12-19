import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { parseArgs } from "node:util";
import { z } from "zod";
import { readApiConfig } from "../backend/apiConfig.ts";
import { loadEnv } from "../backend/util/loadEnv.ts";

const decimal = z.string().regex(/^\d+$/).transform(Number);
const port = decimal.pipe(z.int().min(1).max(65535));

export function devPorts(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      instance: { type: "string", default: "0" },
      "frontend-port": { type: "string" },
      "backend-port": { type: "string" },
    },
  });

  const instance = decimal.pipe(z.int().max(999)).safeParse(values.instance);
  if (!instance.success) throw new Error("--instance must be an integer from 0 to 999");

  function resolvePort(name: "frontend-port" | "backend-port", fallback: number) {
    const parsed = port.safeParse(values[name] ?? String(fallback));
    if (!parsed.success) throw new Error(`--${name} must be an integer from 1 to 65535`);
    return parsed.data;
  }

  const frontend = resolvePort("frontend-port", 3000 + instance.data);
  const backend = resolvePort("backend-port", 8000 + instance.data);
  if (frontend === backend) throw new Error("Frontend and backend ports must be different");
  return { frontend, backend };
}

async function checkPort(port: number, host: string) {
  const server = createServer();
  try {
    server.listen(port, host);
    await once(server, "listening");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
      throw new Error(
        `Port ${port} is already in use. Choose another --instance or override the port.`,
      );
    }
    throw error;
  } finally {
    server.close();
  }
}

async function devAll() {
  const { frontend, backend } = devPorts(process.argv.slice(2));
  // On macOS a wildcard listener can coexist with a loopback listener on the same port.
  for (const host of ["0.0.0.0", "127.0.0.1", "localhost"]) {
    await Promise.all([checkPort(frontend, host), checkPort(backend, host)]);
  }

  // Validate before starting the watcher (it stays alive after a startup failure).
  // Don't pass the backend's root .env to Vite. Each server loads its own files.
  const shell = { ...process.env };
  await loadEnv();
  readApiConfig({ ...process.env, BACKEND_PORT: String(backend) });

  const apiUrl = `http://localhost:${backend}`;
  console.log(`Frontend: http://localhost:${frontend}   API: ${apiUrl}`);
  const servers = [
    start("backend", { BACKEND_PORT: String(backend) }),
    start("frontend", { VITE_FRONTEND_PORT: String(frontend), VITE_BACKEND_API_URL: apiUrl }),
  ];

  function start(directory: string, overrides: NodeJS.ProcessEnv) {
    const args = ["--run", "dev"];
    if (directory === "frontend") args.push("--", "--strictPort");
    return spawn(process.execPath, args, {
      cwd: new URL(`../${directory}/`, import.meta.url),
      env: { ...shell, ...overrides },
      stdio: "inherit",
      detached: true,
    });
  }

  let stopping = false;
  function stop(code: number) {
    if (stopping) return;
    stopping = true;
    process.exitCode = code;
    for (const server of servers) {
      if (!server.pid) continue;
      try {
        // Terminate the entire command group, including watchers and their children.
        process.kill(-server.pid, "SIGTERM");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
    }
  }

  process.once("SIGINT", () => stop(130));
  process.once("SIGTERM", () => stop(143));
  for (const server of servers) {
    server.once("error", (error) => {
      console.error(error.message);
      stop(1);
    });
    server.once("exit", (code) => stop(code ?? 1));
  }
}

if (import.meta.main) {
  devAll().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
