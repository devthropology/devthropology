import { expect, it, vi } from "vitest";
import { GhApi } from "../api/ghApi.ts";
import { TrendsRepository } from "../features/trends/trendsRepository.ts";
import { PostgresComputedUserMetricsRepository } from "../repository/postgresComputedUserMetricsRepository.ts";
import { UNKNOWN_USER } from "../models/gh/user.ts";
import { PostgresRepository } from "../repository/postgresRepository.ts";
import { createSqlClient } from "../repository/sqlClient.ts";
import { getCleanTestDatabase } from "../testUtils/testDatabase.ts";
import { Backfiller } from "./backfiller.ts";

it("fills missing types, retries permission failures and defers 404s to cutoff refresh", async () => {
  const sql = createSqlClient(await getCleanTestDatabase());
  const repo = new PostgresRepository("org", "repo", sql);
  const api = new GhApi("org", "repo", "", undefined);
  const sync = new Backfiller(api, repo, {
    silent: true,
    computedUserMetricsRepository: new PostgresComputedUserMetricsRepository(
      sql,
    ),
    trendsRepository: new TrendsRepository(sql),
  });
  const requests: string[] = [];
  let unavailable = true;
  vi.spyOn(api, "getRateLimit").mockResolvedValue({
    rate: { limit: 5000, used: 1, remaining: 4999, reset: 0 },
  });
  vi.stubGlobal("fetch", async (url: string) => {
    const path = new URL(url).pathname;
    requests.push(path);
    if (path === "/user/100" && unavailable) {
      return new Response(null, { status: 403 });
    }
    if (path === "/user/102" && unavailable) {
      return new Response(null, { status: 404 });
    }
    return Response.json({
      login: "renamed",
      type: path === "/user/101" ? "Bot" : "User",
      name: null,
      avatar_url: "https://example.org/avatar",
      company: null,
      location: null,
      created_at: "2020-01-01T00:00:00Z",
      html_url: "https://github.com/renamed",
    });
  });
  try {
    const ids = await repo.getOrCreateUsers([
      { id: 100, login: "restricted", type: "Bot" },
      { id: 101, login: "automation" },
      { id: 102, login: "unavailable" },
      UNKNOWN_USER,
    ]);
    await repo.insertUserProfile(ids.get(101)!, {
      avatar_url: "https://example.org/avatar",
      name: null,
      company: null,
      location: null,
      email: null,
      github_created_at: "2020-01-01T00:00:00Z",
    });
    const types = async () => {
      const rows = await sql.unsafe(
        `SELECT gh_type FROM "user" WHERE gh_user_id IN (100, 101, 102) ORDER BY gh_user_id`,
      );
      return rows.map((row) => row.gh_type);
    };
    await sync.syncUnsyncedGithubProfiles();
    expect(await types()).toEqual(["Bot", "Bot", null]);
    unavailable = false;
    await sync.syncUnsyncedGithubProfiles();
    expect(requests).toEqual([
      "/user/100",
      "/user/101",
      "/user/102",
      "/user/100",
    ]);
    expect(await types()).toEqual(["User", "Bot", null]);

    await sync.syncGithubProfiles(new Date(Date.now() + 60_000));
    expect(await types()).toEqual(["User", "Bot", "User"]);
  } finally {
    vi.unstubAllGlobals();
    await sql.end({ timeout: 1 });
  }
});
