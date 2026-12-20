import { z } from "zod";
import type { PrBackfillOptions } from "../../../shared/models/prBackfill.ts";
import type { GhApi } from "../../api/ghApi.ts";
import type { BackfillLogEvent } from "../../backfill/backfiller.ts";
import { InvalidPullError } from "../../models/errors/InvalidPullError.ts";
import { RateExceededError } from "../../models/errors/RateExceededError.ts";
import { GithubResponseStatusError } from "../../models/errors/githubResponseErrors.ts";
import { BasicIssueSchema } from "../../models/gh/issue.ts";
import { PullRequestSchema } from "../../models/gh/pullRequest.ts";
import { State } from "../../models/gh/state.ts";
import type { SqlClient } from "../../repository/sqlClient.ts";
import { pendingPrNumbers, PrSnapshotMismatch, savePrMetadata } from "./prBackfillRepository.ts";

// The pull endpoint already includes the issue's labels and author association.
const revision = z.object({ sha: z.string().min(1) });
const metadataSchema = PullRequestSchema.pick({
  number: true,
  state: true,
  merged_by: true,
  changed_files: true,
  commits: true,
}).extend({
  head: revision,
  base: revision,
  labels: BasicIssueSchema.shape.labels,
  author_association: BasicIssueSchema.shape.author_association,
});

async function fetchPrMetadata(api: GhApi, number: number) {
  const pr = await api.getPullRequest(number, metadataSchema);
  if (pr.number !== number || pr.state !== State.CLOSED) throw new PrSnapshotMismatch();
  const [files, commits] = await Promise.allSettled([
    api.getPullRequestFiles(number),
    api.getPullRequestCommits(number),
  ]);
  const limit = RateExceededError.fromSettled([files, commits]);
  if (limit) throw limit;
  if (files.status === "rejected") throw files.reason;
  if (commits.status === "rejected") throw commits.reason;
  return { pr, files: files.value, commits: commits.value };
}

export type PrMetadata = Awaited<ReturnType<typeof fetchPrMetadata>>;

export async function runPrBackfill(
  sql: SqlClient,
  repositoryId: number,
  api: GhApi,
  options: PrBackfillOptions,
  onLog: (event: BackfillLogEvent) => void,
) {
  const log = (message: string, level: BackfillLogEvent["level"] = "info") =>
    onLog({ message, level, timestamp: new Date().toISOString() });
  const numbers = await pendingPrNumbers(sql, repositoryId, options);
  log(`${numbers.length} PRs selected, newest first.`);
  let saved = 0;
  let failed = 0;
  for (const [index, number] of numbers.entries()) {
    const progress = `[${index + 1}/${numbers.length}] PR #${number}`;
    try {
      const data = await fetchPrMetadata(api, number);
      if (await savePrMetadata(sql, repositoryId, api, data)) {
        saved++;
        log(`${progress} updated.`);
      } else {
        log(`${progress} skipped; no longer pending.`);
      }
    } catch (error) {
      // Never send raw GitHub responses (including patches) or SQL parameters to SSE.
      if (error instanceof RateExceededError) {
        throw new Error(`${error.message} ${saved} PRs saved. Run again to resume.`);
      }
      if (error instanceof InvalidPullError || error instanceof PrSnapshotMismatch) {
        failed++;
        log(
          `${progress} ${error instanceof InvalidPullError ? "not found" : "no longer matches stored data"}; left pending.`,
          "error",
        );
        continue;
      }
      const status =
        error instanceof GithubResponseStatusError ? ` (GitHub HTTP ${error.status})` : "";
      throw new Error(`${progress} failed${status}. ${saved} PRs saved. Run again to resume.`);
    }
  }
  log(`${saved} PRs updated. ${api.requestCount} GitHub requests.`);
  if (failed) throw new Error(`${failed} PRs could not be updated and remain pending.`);
}
