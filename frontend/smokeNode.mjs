import { match, strictEqual } from "node:assert/strict";
import { createRequestHandler } from "react-router";

// Import the production bundle before providing runtime-only service bindings.
delete process.env.BACKEND_API_URL;
const build = await import("./build/server/index.js");
const handle = createRequestHandler(build, "production");
process.env.SESSION_SECRET = crypto.randomUUID();
process.env.BACKEND_API_URL = "https://api.example.invalid/";
const login = "https://example.invalid/login";
const page = await handle(new Request(login));
strictEqual(page.status, 200);
match(await page.text(), /name="username"/);

// Exercise a real SSR action without contacting a database or external API.
let target;
globalThis.fetch = async (url) => {
  target = url instanceof Request ? url.url : url.toString();
  return Response.json({ error: "Smoke sign-in rejected" }, { status: 401 });
};
const response = await handle(
  new Request(login, {
    method: "POST",
    headers: { Origin: new URL(login).origin },
    body: new URLSearchParams({ username: "smoke", password: "smoke" }),
  }),
);
strictEqual(target, "https://api.example.invalid/api/auth/login");
match(await response.text(), /Smoke sign-in rejected/);
