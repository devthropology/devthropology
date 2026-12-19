import { expect, test, vi } from "vitest";
import { streamSync } from "./syncStream.ts";

vi.mock("../../util/sleep.ts", () => ({ sleep: async () => {} }));

test("streams logs before sync finishes, then signals completion once", async () => {
  const finish = Promise.withResolvers<void>();
  const log = {
    level: "info" as const,
    message: "Issue 7\n  Fetch: 1s",
    timestamp: "2026-01-01T00:00:00Z",
  };
  const response = streamSync("LATEST_PULL_REQUESTS", 1, async (onLog) => {
    onLog({ ...log, message: " " });
    onLog(log);
    await finish.promise;
  });
  expect(response.headers.get("Content-Type")).toBe("text/event-stream");
  const reader = response.body!.getReader();
  const nextEvent = async () => {
    const frame = new TextDecoder().decode((await reader.read()).value);
    expect(frame).toMatch(/^data: .*\n\n$/);
    return JSON.parse(frame.slice("data: ".length));
  };

  expect((await nextEvent()).type).toBe("info");
  expect((await nextEvent()).type).toBe("start");
  expect(await nextEvent()).toEqual({ type: "log", ...log });
  finish.resolve();
  expect((await nextEvent()).type).toBe("success");
  expect((await nextEvent()).type).toBe("complete");
  expect((await reader.read()).done).toBe(true);
});

test("a rejected sync emits one error and no successful completion", async () => {
  const response = streamSync("LAST_SEEN", 1, async () => {
    throw new Error("archive failed");
  });
  const events = (await response.text())
    .trim()
    .split("\n\n")
    .map((frame) => JSON.parse(frame.slice("data: ".length)));
  expect(events.map((event) => event.type)).toEqual(["info", "start", "error"]);
  expect(events.at(-1).message).toContain("archive failed");
});

test("disconnecting stops delivery without interrupting the sync", async () => {
  const resume = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  const response = streamSync("LATEST", 1, async (onLog) => {
    await resume.promise;
    onLog({ level: "info", message: "still running", timestamp: new Date().toISOString() });
    finished.resolve();
  });
  await response.body!.cancel();
  resume.resolve();
  await finished.promise;
});
