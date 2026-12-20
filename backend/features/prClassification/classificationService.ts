import type { ClassificationRepository } from "./classificationRepository.ts";
import { runSchema, type Classification } from "../../../shared/models/prClassification.ts";
import type { EvidencePreview } from "../../../shared/models/prEvidence.ts";
import { classifyWithSol, definition, fingerprint, version } from "./sol.ts";

export function createClassificationService(
  repository: ClassificationRepository,
  request: typeof fetch = fetch,
) {
  return async function classify(
    repositoryId: number,
    evidence: EvidencePreview,
    apiKey: string | undefined,
    confirmedRevision?: string,
  ): Promise<Classification | { error: string }> {
    const inputHash = fingerprint({ repositoryId, evidence });
    const rows = await repository.history(repositoryId, evidence.number);
    if (!rows.length) return { error: "Merged pull request not found." };
    const id = rows[0].pull_request_id;
    let latest = rows[0].attempt ?? 0;
    const history: Classification["history"] = [];
    let historyWarning: Classification["historyWarning"] = null;
    for (const row of rows) {
      if (!row.attempt) continue;
      const parsed = runSchema.safeParse(row.run);
      if (parsed.success) {
        history.push(
          row.input_hash === inputHash ? parsed.data : { ...parsed.data, previousInput: true },
        );
      } else if (row.run === null && row.attempt === latest && row.recent) {
        historyWarning = "pending";
      } else {
        historyWarning ??= "unreadable";
      }
    }
    const included = evidence.changedFiles.filter((f) => f.selection === "included").length;
    const revision = () => fingerprint({ inputHash, version, latest, historyWarning });

    if (confirmedRevision !== undefined) {
      if (historyWarning === "pending") return { error: "Another attempt is in progress." };
      if (!apiKey) return { error: "OpenAI is not configured on the backend." };
      if (!included) return { error: "At least one stored patch is required." };
      if (confirmedRevision !== revision())
        return { error: "The input or history changed. Refresh and review it before sending." };
      if (!(await repository.reserve(id, latest + 1, inputHash, definition)))
        return { error: "Another attempt was submitted. Refresh before retrying." };
      const run = await classifyWithSol(evidence, apiKey, request);
      latest++;
      await repository.finish(id, latest, run);
      history.unshift(run);
    }
    return {
      title: evidence.title,
      configured: Boolean(apiKey),
      model: definition.model,
      effort: definition.reasoning.effort,
      version,
      revision: revision(),
      included,
      files: evidence.files,
      patchBytes: evidence.patchBytes,
      incomplete:
        evidence.fileStatus !== "complete" ||
        evidence.patchStatus !== "complete" ||
        evidence.changedFiles.length !== evidence.files ||
        evidence.descriptionTruncated ||
        evidence.changedFiles.some((f) => f.selection === "missing" || f.selection === "budget"),
      historyWarning,
      history,
    };
  };
}
