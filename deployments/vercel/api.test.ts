import { expect, it, vi } from "vitest";
import handler from "./api.ts";

const { start, credentials } = vi.hoisted(() => ({
  start: vi.fn(),
  credentials: { url: "postgresql://localhost/mock", password: vi.fn(), ca: "fixture" },
}));

vi.mock("../../backend/main.ts", () => ({ createApp: start }));
vi.mock("./aurora.ts", () => ({ databaseCredentials: () => credentials }));

it("shares cold starts, retries a failed initialization and reuses the warm app", async () => {
  const fetch = vi.fn((request: Request) => new Response(new URL(request.url).pathname));
  start.mockRejectedValueOnce(new Error("cold start")).mockResolvedValue({ app: { fetch } });
  const send = () => handler.fetch(new Request("https://example.invalid/api/repository"));

  await expect(Promise.all([send(), send()])).rejects.toThrow("cold start");
  expect(start).toHaveBeenCalledTimes(1);
  expect(fetch).not.toHaveBeenCalled();

  const responses = await Promise.all([send(), send()]);
  expect(await responses[0].text()).toBe("/api/repository");
  await send();
  expect(start).toHaveBeenCalledTimes(2);
  expect(start).toHaveBeenCalledWith({ database: credentials });
  expect(fetch).toHaveBeenCalledTimes(3);
});
