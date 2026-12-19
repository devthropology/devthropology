import type { BackfillLogEvent } from "../../backfill/backfiller.ts";
import { sleep } from "../../util/sleep.ts";

export function streamSync(
  mode: string,
  count: number,
  run: (onLog: (event: BackfillLogEvent) => void) => Promise<void>,
): Response {
  const encoder = new TextEncoder();
  let disconnected = false;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: { type: string; message: string }) => {
        if (!disconnected) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        }
      };

      send({ type: "info", message: `Starting sync in ${mode} mode with count: ${count}` });
      try {
        send({ type: "start", message: `Starting ${mode} sync` });
        await run((event) => {
          if (event.message.trim()) send({ type: "log", ...event });
        });
        send({ type: "success", message: "Sync completed successfully" });
        send({ type: "complete", message: "Stream closing normally" });
      } catch (error) {
        console.error("SSE: Error during sync:", error);
        const message = error instanceof Error ? error.message : String(error);
        send({ type: "error", message: `Sync failed: ${message}` });
      } finally {
        // Give EventSource time to close after the terminal event rather than reconnecting.
        await sleep(1000);
        if (!disconnected) controller.close();
      }
    },
    cancel() {
      // A browser disconnect stops delivery, not the repository sync.
      disconnected = true;
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
