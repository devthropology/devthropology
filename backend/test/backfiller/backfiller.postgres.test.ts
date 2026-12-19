import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { createGithubArchive } from "../../features/githubArchive/githubArchiveService.ts";
import { readGithubArchiveConfig } from "../../features/githubArchive/githubArchiveConfig.ts";
import { deepStrictEqual as assertEquals } from "node:assert/strict";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { loadTestData } from "../loadTestData.ts";
import { Backfiller } from "../../backfill/backfiller.ts";
import { GhApi } from "../../api/ghApi.ts";
import { IssueType } from "../../models/gh/issueType.ts";
import { State } from "../../models/gh/state.ts";
import { UNKNOWN_USER } from "../../models/gh/user.ts";
import { PostgresRepository } from "../../repository/postgresRepository.ts";
import { z } from "zod";
import {
  AuthorStatsSchema,
  FullIssue,
  FullPullRequest,
  ReviewerStatsSchema,
} from "../../models/dbTypes.ts";
import {
  postgresTailscaleAuthorStats,
  tailscaleIssues,
  tailscaleReviewStats,
} from "./expectedTailscale.ts";
import { expectedIssues } from "./expectedMadeUp.ts";
import { createSqlClient } from "../../repository/sqlClient.ts";
import { getCleanTestDatabase, getTestDatabase } from "../../testUtils/testDatabase.ts";
import { PostgresComputedUserMetricsRepository } from "../../repository/postgresComputedUserMetricsRepository.ts";
import { USER_METRIC_KEYS, USER_METRIC_PERIODS } from "../../../shared/models/userMetrics.ts";
import { TrendsRepository } from "../../features/trends/trendsRepository.ts";

describe("Backfiller with PostgreSQL", () => {
  describe("tailscale", () => {
    let testrepo: PostgresRepository;
    let connectionString: string;

    beforeAll(async () => {
      const db = await getTestDatabase();
      testrepo = db.repository as PostgresRepository;
      connectionString = db.connectionString;
    });

    it("pull requests (50)", async function () {
      const allIssues: (FullIssue | FullPullRequest)[] = [];
      for (let i = 500; i >= 450; i--) {
        const issue = await testrepo.getFullIssue(i);
        allIssues.push(issue);
      }

      normalizeAllIssues(allIssues);
      normalizeAllIssues(tailscaleIssues);

      assertEquals(allIssues.length, 51);
      assertEquals(allIssues, tailscaleIssues);

      // Inspect stored evidence without exposing source code in the API's issue model.
      const sql = createSqlClient(connectionString);
      onTestFinished(() => sql.end({ timeout: 1 }));
      const revisions = await sql`
        SELECT i.gh_issue_id, i.author_association, i.labels_collected_at IS NOT NULL AS labels_observed,
               pr.head_sha, pr.base_sha, merger.gh_login AS merged_by,
               pr.file_collection_status, pr.patch_collection_status,
               pr.patches_collected_at IS NOT NULL AS patches_observed,
               (SELECT count(*)::int FROM pull_request_file f
                JOIN pull_request_file_patch p USING (pull_request_file_id)
                WHERE f.pull_request_id = pr.pull_request_id) AS stored_patches
        FROM issue i
        JOIN pull_request pr USING (issue_id)
        LEFT JOIN "user" merger ON merger.user_id = pr.merged_by_user_id
        WHERE i.repository_id = 1 AND i.gh_issue_id IN (491, 497)
        ORDER BY i.gh_issue_id
      `;
      // PR #90 includes a distinct author/committer, an unlinked account and a merge.
      const commits = await sql`
        SELECT author.gh_login AS author, committer.gh_login AS committer,
               effective.gh_login AS attributed_to, c.authored_at, c.committed_at, c.parent_count
        FROM issue i
        JOIN pull_request pr USING (issue_id)
        JOIN pull_request_commit c USING (pull_request_id)
        JOIN "user" effective ON effective.user_id = c.user_id
        LEFT JOIN "user" author ON author.user_id = c.author_user_id
        LEFT JOIN "user" committer ON committer.user_id = c.committer_user_id
        WHERE i.repository_id = 1 AND i.gh_issue_id = 90
        ORDER BY c.committed_at, c.sha
      `;
      const labels = await sql`
        SELECT l.gh_label_id, l.name, l.color
        FROM issue_label l JOIN issue i USING (issue_id)
        WHERE i.repository_id = 1 AND i.gh_issue_id = 500
        ORDER BY l.gh_label_id
      `;
      expect({
        revisions: [...revisions],
        commits: [...commits],
        labels: [...labels],
      }).toMatchSnapshot("ingested PR metadata and labels");
    });

    it("closed issue count", async function () {
      const issues = await testrepo.getClosedIssues();
      assertEquals(issues.length, 483);

      const allIssues: (FullIssue | FullPullRequest)[] = [];
      for (let i = 500; i >= 450; i--) {
        const issue = await testrepo.getFullIssue(i);
        allIssues.push(issue);
      }

      normalizeAllIssues(allIssues);
      normalizeAllIssues(tailscaleIssues);

      assertEquals(allIssues, tailscaleIssues);
    });

    it("reviewer stats", async function () {
      const reviewStats = await testrepo.getReviewerStats(
        new Date("2020-01-01"),
        new Date("2022-01-01"),
        1,
      );

      const expectedReviewerStats = z.array(ReviewerStatsSchema).parse(tailscaleReviewStats);

      function sortByReviewer<T extends { reviewer: string }>(arr: T[]): T[] {
        return arr.slice().sort((a, b) => a.reviewer.localeCompare(b.reviewer));
      }

      const sortedActual = sortByReviewer(reviewStats);
      const sortedExpected = sortByReviewer(expectedReviewerStats);
      assertEquals(sortedActual, sortedExpected);
    });

    it("author stats", async function () {
      const repositoryId = 1; // Use test repository ID
      const authorStats = await testrepo.getAuthorStats(
        new Date("2020-01-01"),
        new Date("2022-01-01"),
        repositoryId,
      );
      const expectedAuthorStats = z.array(AuthorStatsSchema).parse(postgresTailscaleAuthorStats);

      function sortByAuthor<T extends { author: string }>(arr: T[]): T[] {
        return arr.slice().sort((a, b) => a.author.localeCompare(b.author));
      }

      const sortedActual = sortByAuthor(authorStats);
      const sortedExpected = sortByAuthor(expectedAuthorStats);
      assertEquals(sortedActual, sortedExpected);
    });

    it("repository details", async function () {
      const details = await testrepo.getRepositoryDetails();
      // Should include at least the tailscale repository
      assertEquals(details.length >= 1, true);
      const tailscaleRepo = details.find(
        (repo) => repo.org === "tailscale" && repo.name === "tailscale",
      );
      assertEquals(tailscaleRepo?.repository_id, 1);
      assertEquals(tailscaleRepo?.org, "tailscale");
      assertEquals(tailscaleRepo?.name, "tailscale");
    });
  });

  describe("Individual test cases", () => {
    let connectionString: string;

    beforeAll(async () => {
      connectionString = await getCleanTestDatabase();
    });

    afterEach(async () => {
      // Clean up the database between tests to ensure isolation
      const sql = createSqlClient(connectionString);

      try {
        // Truncate all tables to ensure clean state between tests
        await sql.unsafe(`
          TRUNCATE TABLE 
            pull_request_commit, 
            pull_request_file, 
            pull_request_comment, 
            issue_comment, 
            pull_request_review, 
            pull_request_round_of_review, 
            pull_request, 
            issue, 
            user_activity, 
            "user", 
            repository 
          RESTART IDENTITY CASCADE;
        `);
      } catch (error) {
        console.error("Failed to truncate tables:", error);
      } finally {
        await sql.end({ timeout: 1 });
      }
    });

    it("Process made up PR", async () => {
      const directory = await mkdtemp(join(tmpdir(), "github-archive-integration-"));
      onTestFinished(() => rm(directory, { recursive: true, force: true }));
      await loadTestData("backend/test/data/madeup.jsonl", "org", "repo", 3);
      const ghApi = new GhApi("org", "repo", "testuser", "testtoken");
      const sql = createSqlClient(connectionString);
      const repo = new PostgresRepository("org", "repo", sql);
      const computedMetricsRepo = new PostgresComputedUserMetricsRepository(sql);
      const trendsRepository = new TrendsRepository(sql);

      const backfiller = new Backfiller(ghApi, repo, {
        archive: createGithubArchive(
          { owner: "org", name: "repo" },
          readGithubArchiveConfig({
            GH_ARCHIVE_LOCAL: "true",
            GH_ARCHIVE_DIR: directory,
          }),
        ),
        silent: true,
        computedUserMetricsRepository: computedMetricsRepo,
        trendsRepository,
      });

      await backfiller.syncPullRequests({ mode: "LATEST", count: 3 });

      const testrepo = new PostgresRepository("org", "repo", sql);
      const closedIssues = await testrepo.getClosedIssues();
      // Not sure why I needed to do this, maybe some library version change for ordering
      closedIssues.sort((a: number, b: number) => a - b);
      assertEquals(closedIssues, [1, 3]);

      const issues: (FullIssue | FullPullRequest)[] = [];
      for (let i = 1; i <= 3; i++) {
        issues.push(await testrepo.getFullIssue(i));
      }

      normalizeAllIssues(issues);
      normalizeAllIssues(expectedIssues);

      assertEquals(issues, expectedIssues);

      const patches = await sql`
        SELECT f.filename, f.blob_sha, p.patch
        FROM pull_request_file f
        LEFT JOIN pull_request_file_patch p USING (pull_request_file_id)
        ORDER BY f.filename
      `;
      expect([...patches]).toMatchSnapshot("patches by filename");

      const files = (await readdir(directory, { recursive: true })).filter((f) =>
        f.endsWith(".json.zst"),
      );
      expect(files).toHaveLength(2); // Closed PR #1 and issue #3; open PR #2 is excluded.
      const capture = JSON.parse(
        zstdDecompressSync(
          await readFile(
            join(
              directory,
              files.find((f) => f.includes("/1/"))!,
            ),
          ),
        ).toString(),
      );
      expect(capture).toMatchObject({
        version: 1,
        number: 1,
        type: "pull_request",
        repository: { owner: "org", name: "repo" },
      });
      expect(
        capture.responses.find((r: { endpoint: string }) => r.endpoint.includes("/files?"))
          .response[0].patch,
      ).toBe("patch1");
      expect(
        capture.responses.find((r: { endpoint: string }) =>
          r.endpoint.includes("/issues/1/comments?"),
        ).response[0].node_id,
      ).toBe("PRR_kwDOBqLpXs38bMxk");
      await backfiller.syncPullRequests({ mode: "LATEST", count: 3 });
      expect(
        (await readdir(directory, { recursive: true }))
          .filter((f) => f.endsWith(".json.zst"))
          .sort(),
      ).toEqual(files.sort());

      await Promise.all([
        repo.close(),
        testrepo.close(),
        computedMetricsRepo.close(),
        sql.end({ timeout: 1 }),
      ]);
    });

    it("ingests a GitHub issue comment containing a NUL into PostgreSQL", async () => {
      const originalFetch = globalThis.fetch;
      const sql = createSqlClient(connectionString);
      try {
        await loadTestData("backend/test/data/comments-no-author.jsonl", "org", "repo", 1, {
          "https://api.github.com/repos/org/repo/issues/1/comments?per_page=100&page=1": {
            status: 200,
            body: [
              {
                id: 123456789,
                user: { id: 1, login: "userA" },
                body: "\u0000hello \u0000world\u0000",
                author_association: "MEMBER",
                created_at: "2023-09-15T12:30:00Z",
                updated_at: "2023-09-15T12:30:00Z",
              },
            ],
          },
        });
        const repo = new PostgresRepository("org", "repo", sql);
        const backfiller = new Backfiller(new GhApi("org", "repo", "testuser", "testtoken"), repo, {
          // Keep insert errors visible: Backfiller logs rather than rethrows them.
          silent: false,
          computedUserMetricsRepository: new PostgresComputedUserMetricsRepository(sql),
          trendsRepository: new TrendsRepository(sql),
        });

        await backfiller.syncPullRequests({ mode: "LATEST", count: 1 });

        const comments = await sql.unsafe<{ body: string }[]>(
          "SELECT body FROM issue_comment WHERE gh_issue_comment_id = $1",
          [123456789],
        );
        assertEquals(comments.length, 1);
        assertEquals(comments[0].body, "hello world");
        assertEquals(comments[0].body.includes("\u0000"), false);
      } finally {
        globalThis.fetch = originalFetch;
        await sql.end({ timeout: 1 });
      }
    });

    // Need to expand the json for this and reverify for correctness - PR says 3 comments, but there are 2 + a review
    it("PR was commits with no author", async () => {
      await loadTestData("backend/test/data/comments-no-author.jsonl", "org", "repo", 1);
      const ghApi = new GhApi("org", "repo", "testuser", "testtoken");
      const sql = createSqlClient(connectionString);
      const repo = new PostgresRepository("org", "repo", sql);
      const computedMetricsRepo = new PostgresComputedUserMetricsRepository(sql);
      const trendsRepository = new TrendsRepository(sql);

      const backfiller = new Backfiller(ghApi, repo, {
        silent: true,
        computedUserMetricsRepository: computedMetricsRepo,
        trendsRepository,
      });

      await backfiller.syncPullRequests({ mode: "LATEST", count: 1 });

      const testrepo = new PostgresRepository("org", "repo", sql);
      const closedIssues = await testrepo.getClosedIssues();
      assertEquals(closedIssues, [1]);

      const expectedIssue = {
        _id: 1,
        id: 1,
        title: "Sample Issue Title 1",
        state: "closed",
        body: "This is the description of the issue.",
        created_at: "2023-09-15T10:30:00.000Z",
        updated_at: "2023-09-16T15:45:00.000Z",
        closed_at: "2023-09-17T15:45:00.000Z",
        user: { name: "userA" },
        _pr_id: 1,
        merged_at: "2023-09-17T15:45:00.000Z",
        target_branch: "master",
        source_branch: "main",
        rounds_of_review: 0,
        reviewComments: [],
        issueComments: [
          {
            body: "This looks good!",
            created_at: "2023-09-15T12:30:00.000Z",
            updated_at: "2023-09-15T12:30:00.000Z",
            author_association: "MEMBER",
            user: { name: "userA" },
          },
          {
            body: "I have some concerns about this change.",
            created_at: "2023-09-15T11:30:00.000Z",
            updated_at: "2023-09-15T11:30:00.000Z",
            author_association: "CONTRIBUTOR",
            user: { name: "userB" },
          },
        ],
        commits: [
          {
            message: "Fixes a bug in the code.",
            committed_at: "2023-09-15T10:00:00.000Z",
            user: { name: "userA" },
          },
          {
            message: "Adds a new feature to the code.",
            committed_at: "2023-09-15T11:00:00.000Z",
            user: { name: "userA" },
          },
          {
            committed_at: "2023-09-15T10:58:00.000Z",
            message: "Commit with empty author for testing purposes.",
            user: {
              name: "userA",
            },
          },
          {
            committed_at: "2023-09-15T10:59:00.000Z",
            message: "Commit with null author for testing purposes.",
            user: {
              name: "userA",
            },
          },
        ],
        files: [
          {
            filename: "version/version.go",
            additions: 75,
            deletions: 50,
            changes: 125,
          },
          {
            filename: "version/xversion.go",
            additions: 25,
            deletions: 0,
            changes: 25,
          },
        ],
      };

      const issue = await testrepo.getFullIssue(1);

      normalizeAllIssues([issue]);
      normalizeAllIssues([expectedIssue]);

      assertEquals(issue, expectedIssue);

      await Promise.all([
        repo.close(),
        testrepo.close(),
        computedMetricsRepo.close(),
        sql.end({ timeout: 1 }),
      ]);
    });

    it("includes review metrics for closed unmerged non-main PRs", async () => {
      await loadTestData("backend/test/data/unmerged-reviewed-pr.jsonl", "org", "repo", 1);
      const ghApi = new GhApi("org", "repo", "testuser", "testtoken");
      const sql = createSqlClient(connectionString);
      const repo = new PostgresRepository("org", "repo", sql);
      const computedMetricsRepo = new PostgresComputedUserMetricsRepository(sql);
      const trendsRepository = new TrendsRepository(sql);

      const backfiller = new Backfiller(ghApi, repo, {
        silent: true,
        computedUserMetricsRepository: computedMetricsRepo,
        trendsRepository,
      });

      await backfiller.syncPullRequests({ mode: "LATEST", count: 1 });

      const repositoryDetails = await repo.getRepositoryDetails();
      const repositoryId = repositoryDetails[0].repository_id;
      // This file has changes, but GitHub supplied no patch.
      const [unmerged] = await sql`
        SELECT file_collection_status, patch_collection_status FROM pull_request
      `;
      expect(unmerged).toEqual({
        file_collection_status: "complete",
        patch_collection_status: "unavailable",
      });
      const reviewerMetrics = await computedMetricsRepo.getMetricsForUser(
        repositoryId,
        "reviewer1",
      );

      assertEquals(
        reviewerMetrics.metrics[USER_METRIC_KEYS.PRS_REVIEWED][USER_METRIC_PERIODS.ALL_TIME].value,
        1,
      );
      assertEquals(
        reviewerMetrics.metrics[USER_METRIC_KEYS.PR_COMMENTS_ADDED][USER_METRIC_PERIODS.ALL_TIME]
          .value,
        3,
      );

      await Promise.all([repo.close(), computedMetricsRepo.close(), sql.end({ timeout: 1 })]);
    });

    function setupPullRequest404Test() {
      const originalFetch = globalThis.fetch;
      const sql = createSqlClient(connectionString);
      onTestFinished(async () => {
        globalThis.fetch = originalFetch;
        await sql.end({ timeout: 1 });
      });
      const api = new GhApi("org", "repo", "user", "unused");
      const repo = new PostgresRepository("org", "repo", sql);
      return { api, repo, sql };
    }

    it("distinguishes issue and pull 404s, reaches older PRs and skips both tombstones on rerun", async () => {
      const { api, repo, sql } = setupPullRequest404Test();

      const baseUrl = "https://api.github.com/repos/org/repo";
      const closedAt = "2026-01-29T06:56:27Z";
      const notFound = { status: 404, body: { message: "Not Found" } };
      await loadTestData("backend/test/data/madeup.jsonl", "org", "repo", 3, {
        [`${baseUrl}/issues/3`]: notFound,
        [`${baseUrl}/issues/2`]: {
          status: 200,
          body: {
            number: 2,
            title: "Unavailable PR",
            body: null,
            user: { id: 42, login: "author" },
            state: "closed",
            created_at: "2026-01-28T03:56:07Z",
            updated_at: closedAt,
            closed_at: closedAt,
            pull_request: { url: `${baseUrl}/pulls/2` },
          },
        },
        [`${baseUrl}/pulls/2`]: notFound,
      });
      const getFullIssue = vi.spyOn(api, "getFullIssue");
      const backfiller = new Backfiller(api, repo, {
        silent: true,
        computedUserMetricsRepository: new PostgresComputedUserMetricsRepository(sql),
        trendsRepository: new TrendsRepository(sql),
      });

      const progress = await backfiller.syncPullRequests({
        mode: "LATEST_PULL_REQUESTS",
        count: 3,
      });
      expect(progress.processedCount).toBe(3);
      const repoId = await repo.getRepositoryId("org", "repo");
      const rows = await sql`
        SELECT i.gh_issue_id, i.issue_type_id::int, t.name, i.state, i.closed_at,
               pr.pull_request_id IS NOT NULL AS has_pr
        FROM issue i
        JOIN issue_type t USING (issue_type_id)
        LEFT JOIN pull_request pr USING (issue_id)
        WHERE i.repository_id = ${repoId}
        ORDER BY i.gh_issue_id DESC
      `;
      expect(rows).toMatchObject([
        { gh_issue_id: 3, issue_type_id: IssueType.NOT_FOUND, has_pr: false },
        {
          gh_issue_id: 2,
          issue_type_id: 8,
          name: "pull_request_not_found",
          state: "closed",
          closed_at: new Date(closedAt),
          has_pr: false,
        },
        { gh_issue_id: 1, issue_type_id: IssueType.PULL_REQUEST, has_pr: true },
      ]);
      expect((await repo.getRepositoryOverview(repoId))?.total_prs).toBe(1);

      getFullIssue.mockClear();
      await backfiller.syncPullRequests({ mode: "LATEST", count: 3 });
      expect(getFullIssue).not.toHaveBeenCalled();
    });

    it("a pull 404 keeps synced PR history and closes open stubs without replacing their metadata", async () => {
      const { api, repo, sql } = setupPullRequest404Test();
      await loadTestData("backend/test/data/madeup.jsonl", "org", "repo", 2);
      await repo.insertIssue((await api.getFullIssue(1)).issue, 2);
      await repo.insertIssue((await api.getFullIssue(2)).issue, 0);
      const closedPr = await repo.getFullIssue(1);
      const openPr = await repo.getFullIssue(2);

      // Simulate a stale writer: a normal backward run skips the closed PR.
      const closedAt = new Date("2026-01-29T06:56:27Z");
      for (const number of [1, 2]) {
        await repo.insertIssue(
          {
            number,
            type: IssueType.PULL_REQUEST_NOT_FOUND,
            state: State.CLOSED,
            title: "Pull request not found",
            body: null,
            user: UNKNOWN_USER,
            created_at: new Date(0),
            updated_at: new Date(0),
            closed_at: closedAt,
          },
          0,
        );
      }

      expect(await repo.getFullIssue(1)).toEqual(closedPr);
      expect(await repo.getFullIssue(2)).toEqual({
        ...openPr,
        state: State.CLOSED,
        closed_at: closedAt.toISOString(),
      });
      const repoId = await repo.getRepositoryId("org", "repo");
      const rows = await sql`
        SELECT i.gh_issue_id, i.issue_type_id::int, stats.rounds_of_review
        FROM issue i
        LEFT JOIN pull_request pr USING (issue_id)
        LEFT JOIN pull_request_enhanced_stats stats USING (pull_request_id)
        WHERE i.repository_id = ${repoId}
        ORDER BY i.gh_issue_id
      `;
      expect([...rows]).toEqual([
        {
          gh_issue_id: 1,
          issue_type_id: IssueType.PULL_REQUEST,
          rounds_of_review: 2,
        },
        {
          gh_issue_id: 2,
          issue_type_id: IssueType.PULL_REQUEST_NOT_FOUND,
          rounds_of_review: null,
        },
      ]);
    });

    it("Issue has been moved", async () => {
      await loadTestData("backend/test/data/issue-moved.jsonl", "org", "repo", 1);
      const ghApi = new GhApi("org", "repo", "testuser", "testtoken");
      const sql = createSqlClient(connectionString);
      const repo = new PostgresRepository("org", "repo", sql);
      const computedMetricsRepo = new PostgresComputedUserMetricsRepository(sql);
      const trendsRepository = new TrendsRepository(sql);

      const backfiller = new Backfiller(ghApi, repo, {
        silent: true,
        computedUserMetricsRepository: computedMetricsRepo,
        trendsRepository,
      });

      await backfiller.syncPullRequests({ mode: "LATEST", count: 1 });

      const testrepo = new PostgresRepository("org", "repo", sql);
      const closedIssues = await testrepo.getClosedIssues();
      assertEquals(closedIssues, [1]);

      const expectedIssue = {
        _id: 1,
        id: 1,
        title: "Issue has been moved",
        state: "closed",
        body: "Issue has been moved",
        created_at: "1970-01-01T00:00:00.000Z",
        updated_at: "1970-01-01T00:00:00.000Z",
        closed_at: "1970-01-01T00:00:00.000Z",
        user: { name: "unknown." },
      };
      const issue = await testrepo.getFullIssue(1);
      assertEquals(issue, expectedIssue);

      await Promise.all([
        repo.close(),
        testrepo.close(),
        computedMetricsRepo.close(),
        sql.end({ timeout: 1 }),
      ]);
    });

    it("Issue has been deleted", async () => {
      await loadTestData("backend/test/data/issue-deleted.jsonl", "org", "repo", 1);
      const ghApi = new GhApi("org", "repo", "testuser", "testtoken");
      const sql = createSqlClient(connectionString);
      const repo = new PostgresRepository("org", "repo", sql);
      const computedMetricsRepo = new PostgresComputedUserMetricsRepository(sql);
      const trendsRepository = new TrendsRepository(sql);

      const backfiller = new Backfiller(ghApi, repo, {
        silent: true,
        computedUserMetricsRepository: computedMetricsRepo,
        trendsRepository,
      });

      await backfiller.syncPullRequests({ mode: "LATEST", count: 1 });

      const testrepo = new PostgresRepository("org", "repo", sql);
      const closedIssues = await testrepo.getClosedIssues();
      assertEquals(closedIssues, [1]);

      const expectedIssue = {
        _id: 1,
        id: 1,
        title: "Issue has been deleted",
        state: "closed",
        body: "Issue has been deleted",
        created_at: "1970-01-01T00:00:00.000Z",
        updated_at: "1970-01-01T00:00:00.000Z",
        closed_at: "1970-01-01T00:00:00.000Z",
        user: { name: "unknown." },
      };
      const issue = await testrepo.getFullIssue(1);
      assertEquals(issue, expectedIssue);

      await Promise.all([
        repo.close(),
        testrepo.close(),
        computedMetricsRepo.close(),
        sql.end({ timeout: 1 }),
      ]);
    });

    it("1970 commit date", async () => {
      await loadTestData("backend/test/data/epochCommitDate.jsonl", "org", "repo", 1);
      const ghApi = new GhApi("org", "repo", "testuser", "testtoken");
      const sql = createSqlClient(connectionString);
      const repo = new PostgresRepository("org", "repo", sql);
      const computedMetricsRepo = new PostgresComputedUserMetricsRepository(sql);
      const trendsRepository = new TrendsRepository(sql);

      const backfiller = new Backfiller(ghApi, repo, {
        silent: true,
        computedUserMetricsRepository: computedMetricsRepo,
        trendsRepository,
      });

      await backfiller.syncPullRequests({ mode: "LATEST", count: 1 });

      const testrepo = new PostgresRepository("org", "repo", sql);
      const closedIssues = await testrepo.getClosedIssues();
      assertEquals(closedIssues, [1]);

      const expectedIssue = {
        _id: 1,
        id: 1,
        title: "Test issue",
        state: "closed",
        body: "",
        created_at: "2024-09-01T18:31:38.000Z",
        updated_at: "2024-09-01T18:32:18.000Z",
        closed_at: "2024-09-01T18:31:45.000Z",
        user: { name: "example-user" },
        _pr_id: 1,
        merged_at: "2024-09-01T18:31:45.000Z",
        target_branch: "master",
        source_branch: "test-branch",
        rounds_of_review: 0,
        reviewComments: [],
        issueComments: [],
        commits: [
          {
            message: "Commit message for changes",
            committed_at: "2024-09-01T18:31:38.000Z",
            user: { name: "example-user" },
          },
        ],
        files: [],
      };
      const issue = await testrepo.getFullIssue(1);
      assertEquals(issue, expectedIssue);

      // The old test used to have "commit" for first/last seen
      const expectedActivity = [
        {
          user_id: 1,
          first_seen_issue_id: 1,
          first_seen_timestamp: "2024-09-01T18:31:38.000Z",
          first_seen_activity_type: "issue",
          last_seen_issue_id: 1,
          last_seen_timestamp: "2024-09-01T18:31:38.000Z",
          last_seen_activity_type: "issue",
        },
      ];
      const activity = await testrepo.getUserActivity(1);
      assertEquals(activity, expectedActivity);

      await Promise.all([
        repo.close(),
        testrepo.close(),
        computedMetricsRepo.close(),
        sql.end({ timeout: 1 }),
      ]);
    });
  });
});

const normalizeAllIssues = (items: (FullIssue | FullPullRequest)[]) => {
  for (const item of items) {
    // Sort review comments on pull requests
    if ("reviewComments" in item && item.reviewComments) {
      item.reviewComments.sort(
        (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
      );
    }

    // Sort issue comments
    if ("issueComments" in item && item.issueComments) {
      item.issueComments.sort(
        (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
      );
    }

    // Sort commits on pull requests
    if ("commits" in item && item.commits) {
      // Commits are sorted by the committer date, which is more reliable than the author date.
      item.commits.sort(
        (a, b) => new Date(a.committed_at).getTime() - new Date(b.committed_at).getTime(),
      );
    }
  }
};
