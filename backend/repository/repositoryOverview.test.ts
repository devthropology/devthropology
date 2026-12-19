import { expect, it } from "vitest";
import { getCleanTestDatabase } from "../testUtils/testDatabase.ts";
import { PostgresRepository } from "./postgresRepository.ts";
import { createSqlClient } from "./sqlClient.ts";

it("ranks real extensions deterministically across the top-ten cutoff for files and lines", async () => {
  const sql = createSqlClient(await getCleanTestDatabase());
  try {
    await sql.unsafe(`
      INSERT INTO repository (repository_id, org, name) VALUES (1, 'org', 'repo');
      INSERT INTO "user" (user_id, gh_user_id, gh_login) VALUES (1, 101, 'author');
      INSERT INTO issue (issue_id, repository_id, user_id, gh_issue_id, title, state, created_at, updated_at, issue_type_id)
        VALUES (1, 1, 1, 1, 'files', 'closed', '2026-01-01', '2026-01-01', 2);
      INSERT INTO pull_request (pull_request_id, issue_id, merged_at, additions, deletions, changed_files,
        source_branch, target_branch, comment_count, review_comment_count, commit_count)
        VALUES (1, 1, '2026-01-01', 55, 0, 16, 'feature', 'main', 0, 0, 1);
      INSERT INTO pull_request_file (pull_request_id, filename, status, additions, deletions, changes)
        SELECT 1, filename, 'added', lines, 0, lines FROM (VALUES
          ('Dockerfile', 10), ('dir.v1/README', 10), ('.gitignore', 10), ('config/.env', 10),
          ('.env.local', 3), ('file.spec.K', 2),
          ('file..j', 1), ('file.i', 1), ('file.h', 1), ('file.g', 1), ('file.f', 1),
          ('file.e', 1), ('file.d', 1), ('file.c', 1), ('file.b', 1), ('file.a', 1)
        ) AS files(filename, lines);
    `);

    const repo = new PostgresRepository("org", "repo", sql);
    await repo.updateRepositoryOverview(1);
    const overview = await repo.getRepositoryOverview(1);

    // Extensionless files still contribute to the overall estimates.
    expect(overview?.estimated_total_files).toBe(16);
    expect(overview?.estimated_total_loc).toBe(55);
    expect(overview?.top_file_types_by_count).toEqual(
      [..."abcdefghij"].map((extension) => ({ extension, count: 1 })),
    );
    expect(overview?.top_file_types_by_loc).toEqual([
      { extension: "local", loc: 3 },
      { extension: "k", loc: 2 },
      ...[..."abcdefgh"].map((extension) => ({ extension, loc: 1 })),
    ]);
  } finally {
    await sql.end({ timeout: 1 });
  }
});
