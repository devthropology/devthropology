import { prBackfillPreview, type PrBackfillOptions } from "../../../shared/models/prBackfill.ts";
import { fileCoverage } from "../../models/gh/file.ts";
import { IssueType } from "../../models/gh/issueType.ts";
import type { User } from "../../models/gh/user.ts";
import { PostgresRepository } from "../../repository/postgresRepository.ts";
import type { SqlClient } from "../../repository/sqlClient.ts";
import type { PrMetadata } from "./prBackfillService.ts";

function matchingPRs(
  sql: SqlClient,
  repositoryId: number,
  { since, author }: Omit<PrBackfillOptions, "count">,
) {
  return sql`
    FROM issue i
    JOIN pull_request pr ON pr.issue_id = i.issue_id
    JOIN "user" u ON u.user_id = i.user_id
    WHERE i.repository_id = ${repositoryId}
      AND i.issue_type_id = ${IssueType.PULL_REQUEST} AND i.closed_at IS NOT NULL
      ${since ? sql`AND i.created_at >= ${since + "T00:00:00Z"}::timestamptz` : sql``}
      ${author ? sql`AND u.gh_login = ${author}` : sql``}
  `;
}

export async function previewPrBackfill(
  sql: SqlClient,
  repositoryId: number,
  filters: Omit<PrBackfillOptions, "count">,
) {
  // Group once so changing the author or batch limit doesn't hit the database.
  const rows = await sql`
    SELECT u.gh_login AS author, count(*)::int AS total,
      (count(*) FILTER (WHERE pr.patches_collected_at IS NULL))::int AS remaining
    ${matchingPRs(sql, repositoryId, filters)}
    GROUP BY u.gh_login ORDER BY lower(u.gh_login), u.gh_login
  `;
  return prBackfillPreview.parse(rows);
}

export async function pendingPrNumbers(
  sql: SqlClient,
  repositoryId: number,
  options: PrBackfillOptions,
) {
  const rows = await sql<{ number: number }[]>`
    SELECT i.gh_issue_id AS number
    ${matchingPRs(sql, repositoryId, options)}
      AND pr.patches_collected_at IS NULL
    ORDER BY i.created_at DESC, i.gh_issue_id DESC
    LIMIT ${options.count}
  `;
  return rows.map((row) => row.number);
}

export class PrSnapshotMismatch extends Error {}

// Never replace historical PRs, files or commits. Mismatched revisions must not
// get a completion marker or have current patches attached to unrelated rows.
export async function savePrMetadata(
  sql: SqlClient,
  repositoryId: number,
  repository: { owner: string; repo: string },
  { pr, files, commits }: PrMetadata,
) {
  return sql.begin(async (tx) => {
    const [row] = await tx`
      SELECT i.issue_id, i.labels_collected_at, pr.pull_request_id, pr.changed_files, pr.commit_count
      FROM issue i JOIN pull_request pr ON pr.issue_id = i.issue_id
      WHERE i.repository_id = ${repositoryId} AND i.gh_issue_id = ${pr.number}
        AND i.issue_type_id = ${IssueType.PULL_REQUEST} AND i.closed_at IS NOT NULL
        AND pr.patches_collected_at IS NULL
      FOR UPDATE OF pr, i
    `;
    // Another run may have finished while the GitHub requests were in flight.
    if (!row) return false;
    if (row.changed_files !== pr.changed_files || row.commit_count !== pr.commits) {
      throw new PrSnapshotMismatch();
    }

    const users = [pr.merged_by, ...commits.flatMap((c) => [c.author, c.committer])].filter(
      (user): user is User => user != null,
    );
    const ids = await new PostgresRepository(
      repository.owner,
      repository.repo,
      tx,
    ).getOrCreateUsers(users);
    const userId = (user: User | null | undefined) => (user ? ids.get(user.id)! : null);
    const commitRows = commits.map((c) => ({
      sha: c.commitSha,
      author: userId(c.author),
      committer: userId(c.committer),
      authored: c.authoredAt?.toISOString() ?? null,
      parents: c.parentCount ?? null,
    }));
    const updated = await tx`
      UPDATE pull_request_commit c SET
        author_user_id = x.author, committer_user_id = x.committer,
        authored_at = x.authored, parent_count = x.parents
      FROM jsonb_to_recordset(${tx.json(commitRows)}) AS x(
        sha text, author bigint, committer bigint, authored timestamptz, parents smallint)
      WHERE c.pull_request_id = ${row.pull_request_id} AND c.sha = x.sha
    `;
    if (updated.count !== commits.length) throw new PrSnapshotMismatch();

    const { fileStatus, patchStatus } = fileCoverage(files, pr.changed_files);
    const fileRows = files.map((f) => ({
      filename: f.filename,
      sha: f.sha ?? null,
      patch: f.patch || null,
      additions: f.additions,
      deletions: f.deletions,
      status: f.status,
    }));
    const [matched] = await tx`
      WITH enriched AS (
        UPDATE pull_request_file f SET blob_sha = x.sha
        FROM jsonb_to_recordset(${tx.json(fileRows)}) AS x(
          filename text, sha text, patch text, additions bigint, deletions bigint, status text)
        WHERE f.pull_request_id = ${row.pull_request_id} AND f.filename = x.filename
          AND f.additions = x.additions AND f.deletions = x.deletions AND f.status = x.status
        RETURNING f.pull_request_file_id, x.patch
      ), patches AS (
        INSERT INTO pull_request_file_patch (pull_request_file_id, patch)
        SELECT pull_request_file_id, patch FROM enriched WHERE patch IS NOT NULL
      )
      SELECT count(*)::int AS files FROM enriched
    `;
    if (matched.files !== files.length) throw new PrSnapshotMismatch();

    const labels = row.labels_collected_at == null ? pr.labels : undefined;
    if (labels?.length) {
      await tx`
        INSERT INTO issue_label (issue_id, gh_label_id, name, color)
        SELECT ${row.issue_id}, id, name, color FROM jsonb_to_recordset(${tx.json(labels)})
          AS x(id bigint, name text, color text)
      `;
    }
    await tx`
      UPDATE issue SET author_association = COALESCE(author_association, ${pr.author_association ?? null}),
        labels_collected_at = CASE WHEN ${labels != null} THEN now() ELSE labels_collected_at END
      WHERE issue_id = ${row.issue_id}
    `;
    await tx`
      UPDATE pull_request SET head_sha = ${pr.head.sha}, base_sha = ${pr.base.sha},
        merged_by_user_id = ${userId(pr.merged_by)}, file_collection_status = ${fileStatus},
        patch_collection_status = ${patchStatus}, patches_collected_at = now()
      WHERE pull_request_id = ${row.pull_request_id}
    `;
    return true;
  });
}
