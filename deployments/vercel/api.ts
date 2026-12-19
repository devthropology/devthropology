import { createApp } from "../../backend/main.ts";
import { databaseCredentials } from "./aurora.ts";

async function initialize() {
  const database = await databaseCredentials(process.env);
  const { app } = await createApp(database ? { database } : undefined);
  return app;
}

// Concurrent cold requests share one initialization. A failed startup must not
// poison subsequent requests on a warm function instance.
let startup: ReturnType<typeof initialize> | undefined;

export default {
  async fetch(request: Request) {
    startup ??= initialize().catch((error) => {
      startup = undefined;
      throw error;
    });
    const app = await startup;
    return app.fetch(request);
  },
};
