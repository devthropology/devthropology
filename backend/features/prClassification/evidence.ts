import type { ChangeDetail } from "../../../shared/models/changes.ts";
import { evidencePreviewSchema } from "../../../shared/models/prEvidence.ts";
import type { SqlClient } from "../../repository/sqlClient.ts";
import { categorizeFile } from "../changes/categorizeFile.ts";

type StoredFile = Omit<ChangeDetail["changedFiles"][number], "category"> & {
  id: string;
  bytes: number | null;
};

const descriptionLimit = 20_000;
const patchLimit = 200_000;
const priority = { production: 0, build: 1, test: 2, docs: 3, generated: 4 };

// Keep collection coverage separate from our own omissions. Read sizes first so
// even a large PR only transfers the selected patches from the same snapshot.
export function getEvidencePreview(sql: SqlClient, repositoryId: number, number: number) {
  return sql.begin("isolation level repeatable read read only", async (tx) => {
    const [pr] = await tx`
      SELECT p.pull_request_id, i.gh_issue_id AS number, i.title,
        left(i.body, ${descriptionLimit}) AS description,
        coalesce(length(i.body) > ${descriptionLimit}, false) AS "descriptionTruncated",
        p.source_branch AS "sourceBranch", p.target_branch AS "targetBranch",
        p.changed_files AS files, p.file_collection_status AS "fileStatus",
        p.patch_collection_status AS "patchStatus"
      FROM issue i JOIN pull_request p ON p.issue_id = i.issue_id
      WHERE i.repository_id = ${repositoryId} AND i.gh_issue_id = ${number}
        AND i.issue_type_id = 2 AND p.merged_at IS NOT NULL
    `;
    if (!pr) return null;

    const files = await tx<StoredFile[]>`
      SELECT f.pull_request_file_id AS id, f.filename AS path, f.previous_filename AS "previousPath",
        f.status, f.additions::int, f.deletions::int, octet_length(t.patch) AS bytes
      FROM pull_request_file f
      LEFT JOIN pull_request_file_patch t USING (pull_request_file_id)
      WHERE f.pull_request_id = ${pr.pull_request_id}
      ORDER BY f.filename COLLATE "C"
    `;
    // Stable within each category. Skip whole patches that don't fit, leaving
    // room for smaller files rather than sending a misleading fragment.
    let patchBytes = 0;
    const selected: string[] = [];
    const manifest = files
      .map((file) => ({ ...file, category: categorizeFile(file.path) }))
      .sort((a, b) => priority[a.category] - priority[b.category])
      .map((file) => {
        let selection;
        if (!file.bytes) selection = file.additions + file.deletions ? "missing" : "no_changes";
        else if (file.category === "generated") selection = "generated";
        else if (patchBytes + file.bytes > patchLimit) selection = "budget";
        else {
          selected.push(file.id);
          patchBytes += file.bytes;
          selection = "included";
        }
        return { ...file, selection };
      });
    const patches = new Map<string, string>();
    if (selected.length) {
      const rows = await tx<{ id: string; patch: string }[]>`
        SELECT pull_request_file_id AS id, patch FROM pull_request_file_patch
        WHERE pull_request_file_id IN ${tx(selected)}
      `;
      for (const row of rows) patches.set(row.id, row.patch);
    }
    return evidencePreviewSchema.parse({
      ...pr,
      patchLimit,
      patchBytes,
      changedFiles: manifest.map((file) => ({ ...file, patch: patches.get(file.id) ?? null })),
    });
  });
}
