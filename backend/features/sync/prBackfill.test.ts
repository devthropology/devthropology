import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { GhApi } from "../../api/ghApi.ts";
import { createSqlClient, type SqlClient } from "../../repository/sqlClient.ts";
import { getCleanTestDatabase } from "../../testUtils/testDatabase.ts";
import { pendingPrNumbers, previewPrBackfill } from "./prBackfillRepository.ts";
import { runPrBackfill } from "./prBackfillService.ts";

let sql: SqlClient;
beforeAll(async () => {
  sql = createSqlClient(await getCleanTestDatabase());
  await sql`INSERT INTO "user" (gh_user_id, gh_login) VALUES (1, 'one'), (2, 'two')`;
});
afterAll(async () => {
  await sql?.end({ timeout: 1 });
});

const created = "2025-01-02T00:00:00Z";
async function setup(name: string) {
  const [repo] =
    await sql`INSERT INTO repository (org, name) VALUES ('org', ${name}) RETURNING repository_id`;
  const id = Number(repo.repository_id);
  const add = async (number: number, author = "one", date = created) => {
    const [issue] = await sql`
      INSERT INTO issue (repository_id, user_id, gh_issue_id, title, state, created_at, updated_at, closed_at, issue_type_id)
      SELECT ${id}, user_id, ${number}, 'original', 'closed', ${date}, now(), now(), 2 FROM "user" WHERE gh_login = ${author}
      RETURNING issue_id, user_id
    `;
    const [pr] = await sql`
      INSERT INTO pull_request (issue_id, target_branch, source_branch, comment_count, review_comment_count, commit_count, additions, deletions, changed_files)
      VALUES (${issue.issue_id}, 'main', 'branch', 3, 4, 1, 2, 0, 1) RETURNING pull_request_id
    `;
    await sql`
      INSERT INTO pull_request_commit (pull_request_id, sha, message, user_id, committed_at)
      VALUES (${pr.pull_request_id}, 'abc', 'original', ${issue.user_id}, now())
    `;
    const [file] = await sql`
      INSERT INTO pull_request_file (pull_request_id, filename, status, additions, deletions, changes)
      VALUES (${pr.pull_request_id}, 'a.ts', 'added', 2, 0, 2) RETURNING pull_request_file_id
    `;
    return {
      pull_request_id: pr.pull_request_id,
      pull_request_file_id: file.pull_request_file_id,
      user_id: issue.user_id,
    };
  };
  return { id, add, api: new GhApi("org", name, "", undefined) };
}

function github(input: RequestInfo | URL, filename = "a.ts") {
  const path = new URL(String(input)).pathname;
  const number = Number(path.split("/")[5]);
  if (path.endsWith("/files")) {
    return Response.json([
      {
        filename,
        status: "added",
        changes: 2,
        additions: 2,
        deletions: 0,
        sha: "blob",
        patch: number === 2 ? "+text" : undefined,
      },
    ]);
  }
  if (path.endsWith("/commits")) {
    return Response.json([
      {
        sha: "abc",
        author: { id: 42, login: "original-author" },
        committer: null,
        parents: [],
        commit: { message: "new", author: { date: created }, committer: { date: created } },
      },
    ]);
  }
  return Response.json({
    number,
    state: "closed",
    author_association: "MEMBER",
    labels: [{ id: 8, name: "fix" }],
    head: { sha: "head" },
    base: { sha: "base" },
    changed_files: 1,
    commits: 1,
    merged_by: null,
  });
}

it("enriches only matching PRs, preserves attribution and skips complete and unavailable patches on rerun", async () => {
  const { id, add, api } = await setup("first");
  const other = await setup("other");
  await other.add(2);
  await add(1, "one", "2025-01-01T23:59:59Z");
  const original = await add(2);
  await add(3, "two");
  await add(4);
  const options = { author: "one", since: "2025-01-02", count: 2 };
  expect(await previewPrBackfill(sql, id, options)).toEqual([
    { author: "one", total: 2, remaining: 2 },
  ]);
  expect(await pendingPrNumbers(sql, id, { ...options, count: 1 })).toEqual([4]);
  using fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => github(input));
  await runPrBackfill(sql, id, api, options, vi.fn());
  await runPrBackfill(sql, id, api, options, vi.fn());
  expect(fetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(
    [4, 2].flatMap((n) =>
      ["", "/files", "/commits"].map((suffix) => `/repos/org/first/pulls/${n}${suffix}`),
    ),
  );
  expect(await pendingPrNumbers(sql, id, { count: 10 })).toEqual([3, 1]);
  expect(await pendingPrNumbers(sql, other.id, { count: 10 })).toEqual([2]);
  const [saved] = await sql`
    SELECT pr.pull_request_id, pr.head_sha, pr.base_sha, pr.patch_collection_status,
      i.author_association, l.name, c.user_id, c.message, c.parent_count, c.committer_user_id,
      u.gh_login, f.pull_request_file_id, f.blob_sha, p.patch
    FROM pull_request pr JOIN issue i USING (issue_id) JOIN issue_label l USING (issue_id)
    JOIN pull_request_commit c USING (pull_request_id) JOIN "user" u ON u.user_id = c.author_user_id
    JOIN pull_request_file f USING (pull_request_id) JOIN pull_request_file_patch p USING (pull_request_file_id)
    WHERE pr.pull_request_id = ${original.pull_request_id}
  `;
  expect(saved).toEqual({
    ...original,
    head_sha: "head",
    base_sha: "base",
    patch_collection_status: "complete",
    author_association: "MEMBER",
    name: "fix",
    message: "original",
    parent_count: 0,
    committer_user_id: null,
    gh_login: "original-author",
    blob_sha: "blob",
    patch: "+text",
  });
  const [unavailable] = await sql`
    SELECT patch_collection_status FROM pull_request JOIN issue USING (issue_id)
    WHERE repository_id = ${id} AND gh_issue_id = 4
  `;
  expect(unavailable.patch_collection_status).toBe("unavailable");
});

it("rolls back mismatched file metadata and leaves interrupted requests pending", async () => {
  const { id, add, api } = await setup("interrupted");
  const original = await add(2);
  using fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => github(input, "different.ts"));
  const run = () => runPrBackfill(sql, id, api, { count: 1 }, vi.fn());
  await expect(run()).rejects.toThrow("remain pending");
  const [row] = await sql`
    SELECT author_user_id, patches_collected_at FROM pull_request_commit JOIN pull_request USING (pull_request_id)
    WHERE pull_request_id = ${original.pull_request_id}
  `;
  expect(row).toEqual({ author_user_id: null, patches_collected_at: null });
  fetch.mockResolvedValueOnce(
    new Response(null, { status: 429, headers: { "Retry-After": "60" } }),
  );
  await expect(run()).rejects.toThrow("rate limit");
  expect(await pendingPrNumbers(sql, id, { count: 1 })).toEqual([2]);
});
