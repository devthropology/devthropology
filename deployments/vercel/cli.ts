import { runCli } from "../../backend/cli.ts";
import { databaseCredentials } from "./aurora.ts";

await runCli(() => databaseCredentials(process.env));
