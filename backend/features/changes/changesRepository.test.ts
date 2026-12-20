import { expect, test } from "vitest";
import { changesQuerySchema } from "../../../shared/models/changes.ts";
import { createSqlClient } from "../../repository/sqlClient.ts";
import { getCleanTestDatabase } from "../../testUtils/testDatabase.ts";
import { ChangesRepository } from "./changesRepository.ts";

test("changes scopes merges, menus and overlapping teams to the repository and Eastern calendar dates", async () => {
  const sql = createSqlClient(await getCleanTestDatabase());
  try {
    // March 8 is a 23-hour day in New York. PRs 1–51 share a merge time,
    // #52 is just before midnight, #53 and #54 are outside the requested day.
    await sql.unsafe(`
      INSERT INTO repository (repository_id, org, name) VALUES (1,'org','one'), (2,'org','two');
      INSERT INTO "user" (user_id, gh_user_id, gh_login) VALUES (1,1,'alice'),(2,2,'bob'),(3,3,'other');
      INSERT INTO issue (issue_id,repository_id,user_id,gh_issue_id,title,state,created_at,updated_at,issue_type_id)
        SELECT n, CASE WHEN n=56 THEN 2 ELSE 1 END,
          CASE WHEN n=56 THEN 3 WHEN n=52 THEN 2 ELSE 1 END,
          CASE WHEN n=56 THEN 1 ELSE n END,
          CASE WHEN n=52 THEN 'Fix 50% of #1' ELSE 'Earlier' END,
          'closed','2026-01-01','2026-01-01',2 FROM generate_series(1,56) n;
      INSERT INTO pull_request (pull_request_id,issue_id,merged_at,additions,deletions,changed_files,
        source_branch,target_branch,comment_count,review_comment_count,commit_count)
        SELECT issue_id,issue_id,CASE issue_id
          WHEN 52 THEN '2026-03-09 03:59:59Z'::timestamptz
          WHEN 53 THEN '2026-03-08 04:59:59Z'::timestamptz
          WHEN 54 THEN '2026-03-09 04:00:00Z'::timestamptz
          WHEN 55 THEN NULL
          ELSE '2026-03-08 05:00:00Z'::timestamptz END,
          1,1,1,'branch','release',0,0,1 FROM issue;
      INSERT INTO pull_request_enhanced_stats (pull_request_id,rounds_of_review,bot_rounds_of_review)
        VALUES (52,2,1);
      INSERT INTO pull_request_round_of_review (pull_request_id,rounds) VALUES (52,1),(51,0);
      INSERT INTO pull_request_file (pull_request_id, filename, status, additions, deletions, changes)
        VALUES (52,'retry.test.ts','added',2,0,2);
      INSERT INTO issue_label (issue_id,gh_label_id,name) VALUES (52,1,'bug');
      INSERT INTO pull_request_review (pull_request_id,gh_pull_request_review_id,user_id,author_association,state,submitted_at)
        VALUES (52,1,1,'MEMBER','CHANGES_REQUESTED','2026-03-08 07:00Z'),
          (52,2,1,'MEMBER','APPROVED','2026-03-08 08:00Z'),
          (52,3,2,'MEMBER','COMMENTED','2026-03-08 09:00Z');
      INSERT INTO teams (team_id,repository_id,name,slug,source_type)
        VALUES (1,1,'A','a','manual'),(2,1,'B','b','manual'),(3,2,'C','a','manual');
      INSERT INTO team_members (team_id,user_id,source_type)
        VALUES (1,2,'manual'),(2,2,'manual'),(3,1,'manual');
    `);
    const repo = new ChangesRepository(sql);
    const list = (overrides: Record<string, string> = {}) =>
      repo.list(
        1,
        changesQuerySchema.parse({
          startDate: "2026-03-08",
          endDate: "2026-03-08",
          ...overrides,
        }),
      );
    const first = await list();
    expect(first.total).toBe(52);
    expect(first.authors).toEqual(["alice", "bob"]);
    expect(first.teams.map((t) => t.slug)).toEqual(["a", "b"]);
    expect(first.rows).toHaveLength(50);
    expect(first.rows.slice(0, 3).map((r) => [r.number, r.rounds])).toEqual([
      [52, 3],
      [51, 0],
      [50, null],
    ]);
    expect(first.nextNumber).toBe(2);
    const second = await list({ page: "2" });
    expect(second.previousNumber).toBe(3);
    expect(second.rows.map((r) => r.number)).toEqual([2, 1]);
    expect(await repo.detail(1, 52)).toMatchObject({
      author: "bob",
      rounds: 3,
      labels: ["bug"],
      reviewers: [{ login: "alice", state: "APPROVED" }],
      changedFiles: [{ path: "retry.test.ts", category: "test", additions: 2 }],
    });
    expect((await repo.detail(1, 1))?.author).toBe("alice");
    expect((await repo.detail(2, 1))?.author).toBe("other");
    expect(await repo.detail(2, 52)).toBeNull();
    expect(await repo.detail(1, 55)).toBeNull();
    expect(await list({ page: "3" })).toMatchObject({ total: 52, rows: [] });
    expect((await list({ teams: "a,b" })).rows.map((r) => r.number)).toEqual([52]);
    expect((await list({ teams: "missing" })).total).toBe(0);
    expect((await list({ users: "alice" })).total).toBe(51);
    expect((await list({ users: "alice,bob", q: "fIX 50%" })).total).toBe(1);
    expect((await list({ q: "#1" })).rows.map((r) => r.number)).toEqual([1]);
    expect((await list({ sort: "rounds", direction: "asc" })).rows[0].number).toBe(51);
  } finally {
    await sql.end();
  }
});
