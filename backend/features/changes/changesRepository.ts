import { classifierVersion } from "../../../shared/models/prClassification.ts";
import { categorizeFile } from "./categorizeFile.ts";
import type { SqlClient } from "../../repository/sqlClient.ts";
import {
  changeDetailSchema,
  changesPageSize,
  changesTimeZone,
  changesResponseSchema,
  type ChangesQuery,
} from "../../../shared/models/changes.ts";

export class ChangesRepository {
  constructor(private readonly sql: SqlClient) {}

  async list(repositoryId: number, query: ChangesQuery) {
    const sql = this.sql;
    const { startDate, endDate, users, teams, q, sort, direction, page } = query;
    const classification = query.table === "classification";
    // Prefer a successful run over subsequent failures, without multiplying
    // rows or loading patches for the table.
    const analysis = classification
      ? sql`,
      COALESCE((
        SELECT CASE
          WHEN c.run IS NULL AND c.created_at > now() - interval '2 minutes' THEN '"pending"'::jsonb
          WHEN c.run #>> '{result,status}' = 'completed' THEN c.run #> '{result,findings}'
          ELSE '"failed"'::jsonb END
        FROM pull_request_classification c
        WHERE c.pull_request_id = m.pull_request_id AND c.version = ${classifierVersion}
        ORDER BY (c.run #>> '{result,status}' IS NOT DISTINCT FROM 'completed') DESC,
          c.attempt DESC LIMIT 1
      ), CASE WHEN m.patch_collection_status = 'unavailable'
           THEN '"no_patches"'::jsonb ELSE '"unclassified"'::jsonb END) AS classification
    `
      : sql``;
    // Coverage uses the whole date/author/search selection, even when the
    // table is narrowed to e.g. unclassified PRs or a particular purpose.
    const coverage = classification
      ? sql`(SELECT json_build_object('total', count(*),
              'classified', count(*) FILTER (WHERE jsonb_typeof(classification) = 'object'))
            FROM eligible) AS coverage,`
      : sql``;
    const { purpose, effect } = query;
    let byPurpose = sql``;
    if (purpose === "classified") byPurpose = sql`AND jsonb_typeof(classification) = 'object'`;
    else if (purpose === "unclassified")
      byPurpose = sql`AND jsonb_typeof(classification) <> 'object'`;
    else if (purpose) byPurpose = sql`AND classification->>'purpose' = ${purpose}`;
    const byEffect = effect ? sql`AND classification->>'runtimeEffect' = ${effect}` : sql``;
    const order = {
      title: sql`lower(title)`,
      author: sql`lower(author)`,
      lines: sql`additions + deletions`,
      files: sql`files`,
      rounds: sql`rounds`,
      merged: sql`merged`,
    }[sort];
    const byTeam = teams.length
      ? sql`AND EXISTS (
          SELECT 1 FROM teams t JOIN team_members tm ON tm.team_id = t.team_id
          WHERE t.repository_id = ${repositoryId} AND t.slug IN ${sql(teams)}
            AND tm.user_id = m.user_id
        )`
      : sql``;
    // A leading # requests an exact PR. Bare numbers can also be part of a title.
    const byTitle = sql`strpos(lower(title), lower(${q})) > 0`;
    let search = sql``;
    if (/^#\d+$/.test(q)) search = sql`AND number::text = ${q.slice(1)}`;
    else if (/^\d+$/.test(q)) search = sql`AND (number::text = ${q} OR ${byTitle})`;
    else if (q) search = sql`AND ${byTitle}`;

    // Keep the author menu independent of the current search/selection. Count
    // before paging so even an out-of-range page has the correct total.
    // One extra row on either side lets the drawer cross page boundaries
    // without calculating a second ordering or sending the entire result set.
    const offset = (page - 1) * changesPageSize;
    const [result] = await sql`
      WITH merged_prs AS (
        SELECT i.gh_issue_id AS number, i.title, i.user_id, u.gh_login AS author,
          pr.pull_request_id, pr.additions, pr.deletions, pr.changed_files AS files,
          pr.merged_at AS merged, pr.patch_collection_status
        FROM issue i
        JOIN pull_request pr ON pr.issue_id = i.issue_id
        JOIN "user" u ON u.user_id = i.user_id
        WHERE i.repository_id = ${repositoryId}
          AND i.issue_type_id = 2
          AND pr.merged_at >= (${startDate}::date::timestamp AT TIME ZONE ${changesTimeZone})
          AND pr.merged_at < ((${endDate}::date + 1)::timestamp AT TIME ZONE ${changesTimeZone})
      ), eligible AS (
        SELECT m.* ${analysis} FROM merged_prs m
        WHERE true
          ${users.length ? sql`AND author IN ${sql(users)}` : sql``}
          ${byTeam}
          ${search}
      ), matches AS (
        SELECT * FROM eligible WHERE true ${byPurpose} ${byEffect}
      ), paged AS (
        SELECT number, title, author, additions, deletions, files, merged,
          ${classification ? sql`classification,` : sql``}
          -- Unless sorting by rounds, Postgres can defer these indexed lookups
          -- until after the limit instead of joining review stats for every PR.
          COALESCE(
            (SELECT s.rounds_of_review + s.bot_rounds_of_review
             FROM pull_request_enhanced_stats s WHERE s.pull_request_id = m.pull_request_id),
            (SELECT r.rounds FROM pull_request_round_of_review r
             WHERE r.pull_request_id = m.pull_request_id)
          ) AS rounds
        FROM matches m
        ORDER BY ${order} ${direction === "asc" ? sql`ASC` : sql`DESC`} NULLS LAST, number DESC
        LIMIT ${changesPageSize + (offset ? 2 : 1)} OFFSET ${Math.max(offset - 1, 0)}
      )
      SELECT
        (SELECT count(*)::int FROM matches) AS total,
        ${coverage}
        ARRAY(SELECT DISTINCT author FROM merged_prs ORDER BY author) AS authors,
        ARRAY(SELECT json_build_object('slug', slug, 'name', name)
              FROM teams WHERE repository_id = ${repositoryId} ORDER BY name, slug) AS teams,
        ARRAY(SELECT row_to_json(p) FROM paged p) AS rows
    `;
    const rows = result.rows;
    const previousNumber = offset ? (rows.shift()?.number ?? null) : null;
    const nextNumber = rows.length > changesPageSize ? rows.pop().number : null;
    return changesResponseSchema.parse({ ...result, previousNumber, nextNumber });
  }

  async detail(repositoryId: number, number: number) {
    const [row] = await this.sql`
      SELECT i.gh_issue_id AS number, i.title, i.body AS description, u.gh_login AS author,
        i.created_at AS created, pr.merged_at AS merged,
        pr.source_branch AS "sourceBranch", pr.target_branch AS "targetBranch",
        pr.additions, pr.deletions, pr.changed_files AS files, pr.commit_count AS commits,
        pr.file_collection_status AS "fileStatus",
        COALESCE(s.rounds_of_review + s.bot_rounds_of_review, r.rounds) AS rounds,
        s.first_review_at AS "firstReview", s.first_effective_approval_at AS "effectiveApproval",
        ARRAY(SELECT name FROM issue_label WHERE issue_id = i.issue_id ORDER BY name) AS labels,
        ARRAY(
          SELECT DISTINCT ON (reviewer.gh_login)
            json_build_object('login', reviewer.gh_login, 'state', review.state)
          FROM pull_request_review review JOIN "user" reviewer ON reviewer.user_id = review.user_id
          WHERE review.pull_request_id = pr.pull_request_id AND review.user_id <> i.user_id
            AND review.submitted_at IS NOT NULL AND review.state <> 'PENDING'
          ORDER BY reviewer.gh_login, review.submitted_at DESC, review.gh_pull_request_review_id DESC
        ) AS reviewers,
        ARRAY(
          SELECT json_build_object('path', f.filename, 'previousPath', f.previous_filename,
            'additions', f.additions, 'deletions', f.deletions, 'status', f.status)
          FROM pull_request_file f WHERE f.pull_request_id = pr.pull_request_id
          ORDER BY f.filename
        ) AS "changedFiles"
      FROM issue i
      JOIN pull_request pr ON pr.issue_id = i.issue_id
      JOIN "user" u ON u.user_id = i.user_id
      LEFT JOIN pull_request_enhanced_stats s ON s.pull_request_id = pr.pull_request_id
      LEFT JOIN pull_request_round_of_review r ON r.pull_request_id = pr.pull_request_id
      WHERE i.repository_id = ${repositoryId} AND i.gh_issue_id = ${number}
        AND i.issue_type_id = 2 AND pr.merged_at IS NOT NULL
    `;
    if (!row) return null;
    return changeDetailSchema.parse({
      ...row,
      created: row.created.toISOString(),
      merged: row.merged.toISOString(),
      firstReview: row.firstReview?.toISOString() ?? null,
      effectiveApproval: row.effectiveApproval?.toISOString() ?? null,
      changedFiles: row.changedFiles.map((file: { path: string }) => ({
        ...file,
        category: categorizeFile(file.path),
      })),
    });
  }
}
