import { expect, it } from "vitest";
import { TrendsRepository } from "../features/trends/trendsRepository.ts";
import { PostgresUserRelationshipRepository } from "./postgresUserRelationshipRepository.ts";
import { getCleanTestDatabase } from "../testUtils/testDatabase.ts";
import { PostgresComputedUserMetricsRepository } from "./postgresComputedUserMetricsRepository.ts";
import { PostgresRepository } from "./postgresRepository.ts";
import { createSqlClient } from "./sqlClient.ts";

it("counts a PR once in its first review month and all comments in their own months", async () => {
  const sql = createSqlClient(await getCleanTestDatabase());
  try {
    await sql.unsafe(`
      INSERT INTO repository (repository_id, org, name) VALUES (1, 'org', 'one'), (2, 'org', 'two');
      INSERT INTO "user" (user_id, gh_user_id, gh_login) VALUES (1, 101, 'author'), (2, 102, 'reviewer');
      INSERT INTO issue (issue_id, repository_id, user_id, gh_issue_id, title, state, created_at, updated_at, issue_type_id) VALUES
        (1, 1, 1, 1, 'main', 'closed', '2026-01-01', '2026-01-01', 2),
        (2, 1, 1, 2, 'master', 'closed', '2026-01-01', '2026-01-01', 2),
        (3, 1, 2, 3, 'self', 'closed', '2026-01-01', '2026-01-01', 2),
        (4, 2, 1, 4, 'other repo', 'closed', '2026-01-01', '2026-01-01', 2),
        (5, 1, 1, 5, 'release', 'closed', '2026-01-01', '2026-01-01', 2),
        (6, 1, 1, 6, 'unmerged', 'closed', '2026-01-01', '2026-01-01', 2);
      INSERT INTO pull_request (pull_request_id, issue_id, merged_at, additions, deletions, changed_files,
        source_branch, target_branch, comment_count, review_comment_count, commit_count)
        SELECT issue_id, issue_id, CASE WHEN issue_id != 6 THEN '2026-03-01'::timestamp END, 1, 0, 1,
          'feature', CASE issue_id WHEN 2 THEN 'Master' WHEN 5 THEN 'release' ELSE 'main' END, 0, 0, 1 FROM issue WHERE repository_id IN (1, 2);
      INSERT INTO pull_request_review (pull_request_id, gh_pull_request_review_id, user_id, body, state, submitted_at, author_association) VALUES
        (1, 10, 2, '', 'APPROVED', '2026-01-02', 'MEMBER'),
        (1, 11, 2, 'feedback', 'COMMENTED', '2026-02-01', 'MEMBER'),
        (2, 12, 2, '', 'COMMENTED', '2026-01-01', 'MEMBER');
      INSERT INTO pull_request_comment (pull_request_id, gh_pull_request_comment_id, path, user_id, body, created_at, updated_at, author_association) VALUES
        (1, 20, 'file', 2, 'a', '2026-02-02', '2026-02-02', 'MEMBER'),
        (1, 21, 'file', 2, 'b', '2026-02-02', '2026-02-02', 'MEMBER');
      INSERT INTO issue_comment (issue_id, gh_issue_comment_id, user_id, body, created_at, updated_at, author_association)
        SELECT issue_id, issue_id + 30, 2, 'comment', '2026-02-03', '2026-02-03', 'MEMBER' FROM issue WHERE repository_id IN (1, 2);
    `);
    const repo = new PostgresRepository("org", "one", sql);
    expect(await repo.getUserMonthlyReviewMetrics(1, "reviewer")).toEqual({
      prsReviewed: [
        { month: "2026-01", value: 1 },
        { month: "2026-02", value: 1 },
      ],
      prComments: [{ month: "2026-02", value: 5 }],
    });
    expect(await repo.getUserMonthlyReviewMetrics(2, "reviewer")).toEqual({
      prsReviewed: [{ month: "2026-02", value: 1 }],
      prComments: [{ month: "2026-02", value: 1 }],
    });
    expect(
      await new PostgresComputedUserMetricsRepository(sql).getMetricsForUser(1, "reviewer"),
    ).toEqual({ metrics: {} });

    // Identical timestamps must still produce disjoint, reproducible pages.
    const created = await Promise.all(
      [0, 1].map((offset) => repo.getUserPullStats(1, "author", 1, offset)),
    );
    expect(created.map((page) => page.recent_pulls[0].gh_issue_id)).toEqual([6, 5]);
    const reviewed = await Promise.all(
      [0, 1].map((offset) => repo.getUserIssueReviews(1, "reviewer", 1, offset)),
    );
    expect(reviewed.map((page) => page.recent_issue_reviews[0].gh_issue_id)).toEqual([6, 5]);
  } finally {
    await sql.end({ timeout: 1 });
  }
});

it("uses account types for ranks and counts each comment once even on a bot's review page", async () => {
  const sql = createSqlClient(await getCleanTestDatabase());
  try {
    await sql.unsafe(`
      INSERT INTO repository (repository_id, org, name) VALUES (10, 'org', 'bots');
      INSERT INTO "user" (user_id, gh_user_id, gh_login, gh_type) VALUES
        (10, 110, 'auto-author', 'Bot'), (11, 111, 'auto-reviewer', 'Bot'),
        (12, 112, 'person[bot]', 'User'), (13, 113, 'unknown[bot]', NULL);
      INSERT INTO issue (issue_id, repository_id, user_id, gh_issue_id, title, state, created_at, updated_at, issue_type_id)
        VALUES (10, 10, 10, 42, 'automation', 'closed', '2026-01-01', '2026-01-02', 2);
      INSERT INTO pull_request (pull_request_id, issue_id, merged_at, additions, deletions, changed_files,
        source_branch, target_branch, comment_count, review_comment_count, commit_count)
        VALUES (10, 10, '2026-01-02', 8, 2, 1, 'feature', 'main', 5, 0, 1);
      INSERT INTO issue_comment (issue_id, gh_issue_comment_id, user_id, body, created_at, updated_at, author_association)
        SELECT 10, id, actor, 'feedback', '2026-01-01 12:00Z', '2026-01-01 12:00Z', 'MEMBER'
        FROM (VALUES (1, 10), (2, 11), (3, 11), (4, 12), (5, 13)) events(id, actor);
    `);

    const repo = new PostgresRepository("org", "bots", sql);
    await repo.updateUserActivity();
    const metrics = new PostgresComputedUserMetricsRepository(sql);
    await metrics.recomputeAllMetricsForRepository(10);
    const overview = await repo.getUserActivityOverview(10);
    expect(overview).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          gh_login: "auto-author",
          is_bot: true,
          prs_merged: 1,
          prs_merged_rank: null,
          lines_modified: 10,
          lines_modified_rank: null,
        }),
        expect.objectContaining({
          gh_login: "auto-reviewer",
          is_bot: true,
          pr_comments: 2,
          pr_comments_rank: null,
          prs_reviewed: 1,
          prs_reviewed_rank: null,
        }),
        expect.objectContaining({ gh_login: "person[bot]", is_bot: false, pr_comments_rank: 1 }),
        expect.objectContaining({ gh_login: "unknown[bot]", is_bot: false, pr_comments_rank: 1 }),
      ]),
    );
    const person = await metrics.getMetricsForUser(10, "person[bot]");
    expect(person.metrics.pr_comments_added.all).toEqual({ value: 1, rank: 1, rankOutOf: 2 });
    const bot = await metrics.getMetricsForUser(10, "auto-reviewer");
    expect(bot.metrics.pr_comments_added.all).toEqual({ value: 2, rank: null, rankOutOf: null });

    // Trends exclude bot authors; relationships exclude bot reviewers, not their targets.
    const trends = new TrendsRepository(sql);
    expect((await trends.getReviewRoundsInsights(10)).points).toEqual([]);
    await trends.recomputeMonthlyForRepository(10);
    expect(await trends.getComputedMonthly(10)).toEqual([]);
    const relationships = new PostgresUserRelationshipRepository(sql);
    const comments = await relationships.fetchCommentEvents(10, null);
    expect(comments.map((event) => Number(event.actor_id)).sort()).toEqual([12, 13]);

    const pulls = await repo.getUserPullStats(10, "auto-author", 1);
    expect(pulls.recent_pulls[0]).toMatchObject({
      author_comments: 1,
      non_author_comments: 2,
      bot_comments: 2,
    });
    const reviewed = await repo.getUserIssueReviews(10, "auto-reviewer", 1);
    expect(reviewed.recent_issue_reviews[0]).toMatchObject({
      author_comments: 1,
      reviewer_comments: 2,
      other_user_comments: 2,
      bot_comments: 0,
      was_first_reviewer: null,
    });
    const human = await repo.getUserIssueReviews(10, "person[bot]", 1);
    expect(human.recent_issue_reviews[0]).toMatchObject({
      author_comments: 1,
      reviewer_comments: 1,
      other_user_comments: 1,
      bot_comments: 2,
      was_first_reviewer: true,
    });
  } finally {
    await sql.end({ timeout: 1 });
  }
});
