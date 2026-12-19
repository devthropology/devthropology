import { Buffer } from "node:buffer";
import { z } from "zod";
import { InvalidPullError } from "../models/errors/InvalidPullError.ts";
import { RateExceededError } from "../models/errors/RateExceededError.ts";
import { GithubUserFetchError } from "../models/errors/GithubUserFetchError.ts";
import { PullRequest, PullRequestSchema } from "../models/gh/pullRequest.ts";
import { Commit, NullableCommitSchema } from "../models/gh/commit.ts";
import { RateLimit, RateLimitSchema } from "../models/gh/rateLimit.ts";
import { ReviewSchema } from "../models/gh/review.ts";
import { GhCommentSchema, GhIssueCommentSchema } from "../models/gh/comment.ts";
import { PullRequestNumberSchema } from "../models/gh/pullRequestNumber.ts";
import { State } from "../models/gh/state.ts";
import { File, FileSchema } from "../models/gh/file.ts";
import { BasicIssue, BasicIssueSchema, HydratedIssue } from "../models/gh/issue.ts";
import { NotFound } from "../models/errors/notFound.ts";
import { IssueType } from "../models/gh/issueType.ts";
import { HydratedPullRequest } from "../models/gh/hydratedPullRequest.ts";
import { JsonValue } from "../test/mock_fetch.ts";
import { IssueMoved } from "../models/errors/IssueMoved.ts";
import { IssueDeleted } from "../models/errors/IssueDeleted.ts";
import { GhUserProfile, GhUserProfileSchema } from "../models/gh/userProfile.ts";
import { GhTeam, GhTeamSchema } from "../models/gh/team.ts";
import { User, UserSchema } from "../models/gh/user.ts";
import {
  GithubResponseParseError,
  GithubResponseShapeError,
  GithubResponseStatusError,
} from "../models/errors/githubResponseErrors.ts";

import type { GithubCredentialsProvider } from "../models/githubCredentials.ts";

interface EndpointResponse {
  endpoint: string;
  response: JsonValue;
  status: number;
}

export interface FetchedIssue {
  issue: HydratedIssue;
  responses: EndpointResponse[];
}

// A local block can come from another issue. Prefer this issue's own HTTP errors.
class BlockedRequestError extends RateExceededError {}

export class GhApi {
  baseUrl = "https://api.github.com";
  owner: string;
  repo: string;
  username: string;
  token: string | undefined;
  private requests = 0;
  private throttle?: RateExceededError;

  get requestCount(): number {
    return this.requests;
  }

  getActiveRateLimit(): RateExceededError | undefined {
    return this.throttle && this.throttle.retryAt > Date.now() ? this.throttle : undefined;
  }

  constructor(
    owner: string,
    repo: string,
    username: string,
    token: string | undefined,
    private readonly credentials?: GithubCredentialsProvider,
  ) {
    this.owner = owner;
    this.repo = repo;
    this.username = username;
    this.token = token;
  }

  async getFullIssue(number: number): Promise<FetchedIssue> {
    // Raw pages belong to this fetch, even when another issue finishes first.
    const responses: EndpointResponse[] = [];
    const issue = await this.getIssue(number, responses);
    const type = issue.pull_request ? IssueType.PULL_REQUEST : IssueType.ISSUE;
    if (type === IssueType.ISSUE || issue.state === State.OPEN) {
      return { issue: { ...issue, hydrated_pull_request: undefined, type }, responses };
    }

    const pullRequest = await this.getPullRequest(number, issue.closed_at, responses);
    const components = [
      this.fetchAndParse("commits", NullableCommitSchema, number, responses),
      this.fetchAndParse("files", FileSchema, number, responses),
      this.fetchAndParse("reviews", ReviewSchema, number, responses),
      pullRequest.comments
        ? this.fetchAndParse("comments", GhIssueCommentSchema, number, responses, "issues")
        : [],
      pullRequest.review_comments
        ? this.fetchAndParse("comments", GhCommentSchema, number, responses)
        : [],
    ] as const;
    const [ghCommits, files, reviews, issueComments, prComments] = await Promise.all(
      components,
    ).catch(async (error) => {
      const results = await Promise.allSettled(components);
      const failures = results.filter(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected" && !(result.reason instanceof BlockedRequestError),
      );
      throw RateExceededError.fromSettled(failures) ?? failures[0]?.reason ?? error;
    });

    let foundCommitWithNoAuthor = false;
    const commitsWithAuthor: Commit[] = ghCommits.map((ghCommit): Commit => {
      let author = ghCommit.user;
      // In the event that a commit has no User (person must not have their .gitconfig set up properly), we assign the author of the PR to the commit
      if (ghCommit.user === null || ghCommit.user === undefined) {
        foundCommitWithNoAuthor = true;
        author = pullRequest.user;
      }
      // Year of github founding; could also check for 1970 but could be error prone due to offsets; could also do less than 1971
      if (ghCommit.commitTime < new Date("2008-01-01T00:00:00Z")) {
        console.log(
          `Found commit with ancient date for PR ${number} - with ancient date ${ghCommit.commitTime} setting it issue creation ${issue.created_at}`,
        );
        ghCommit.commitTime = issue.created_at;
      }
      return {
        // TODO: should this be written in a way for typescript to know that author is not nullable?
        ...ghCommit,
        user: author!,
      };
    });
    // This exists here to only log once per PR
    if (foundCommitWithNoAuthor) {
      console.log(
        `Found commit with no author for PR ${number} - assigning to ${pullRequest.user.login}`,
      );
    }

    // TODO: come back and fix this, perhaps making HydratedPullRequest a proper interface and having this class just return the objects from the API
    const hydratedPullRequest: HydratedPullRequest = {
      sourceBranch: pullRequest.head.ref,
      targetBranch: pullRequest.base.ref,
      ...pullRequest,
      commentList: prComments,
      commitList: commitsWithAuthor,
      reviews,
      files,
      issueCommentList: issueComments,
    };
    return {
      issue: { ...issue, hydrated_pull_request: hydratedPullRequest, type: IssueType.PULL_REQUEST },
      responses,
    };
  }

  async getMostRecentIssue(): Promise<number> {
    const url = `${this.baseUrl}/repos/${this.owner}/${this.repo}/issues?per_page=1&page=1&direction=desc&state=all`;
    const response = await this.request(url);
    const issues = await this.readJson(url, response);
    return PullRequestNumberSchema.parse(Array.isArray(issues) ? issues[0] : undefined).number;
  }

  async getUserProfile(account: string | number): Promise<GhUserProfile> {
    // Sync by stable ID so renamed or recycled logins cannot point at another user.
    const url =
      typeof account === "number"
        ? `${this.baseUrl}/user/${account}`
        : `${this.baseUrl}/users/${account}`;
    const response = await this.request(url);

    if (!response.ok) {
      throw new GithubUserFetchError(
        response.status,
        `GitHub user request failed with status ${response.status}`,
      );
    }

    const json = await response.json();
    return GhUserProfileSchema.parse(json);
  }

  async getOrgTeams(org: string): Promise<GhTeam[]> {
    return await this.fetchCollection(`${this.baseUrl}/orgs/${org}/teams`, GhTeamSchema);
  }

  async getTeamMembers(org: string, teamSlug: string): Promise<User[]> {
    return await this.fetchCollection(
      `${this.baseUrl}/orgs/${org}/teams/${teamSlug}/members`,
      UserSchema,
    );
  }

  async teamHasRepositoryAccess(
    org: string,
    teamSlug: string,
    owner: string,
    repo: string,
  ): Promise<boolean> {
    const url = `${this.baseUrl}/orgs/${org}/teams/${teamSlug}/repos/${owner}/${repo}`;
    const response = await this.request(url);

    if (response.status === 404) {
      return false;
    }
    if (!response.ok && response.status !== 204) {
      const body = await response.text();
      throw new Error(
        `GitHub team repository check failed with status ${response.status}: ${body}`,
      );
    }

    return true;
  }

  async getIssue(number: number, responses?: EndpointResponse[]): Promise<BasicIssue> {
    const url = `${this.baseUrl}/repos/${this.owner}/${this.repo}/issues/${number}`;
    const response = await this.request(url, { redirect: "manual" });

    if (response.status == 301) {
      throw new IssueMoved(number);
    }
    if (response.status === 404) {
      throw new NotFound(number, url);
    }
    if (response.status === 410) {
      throw new IssueDeleted(number);
    }
    const json = await this.readJson(url, response, responses);
    return this.parseGitHubResponse(BasicIssueSchema, json, {
      schemaName: "BasicIssueSchema",
      url,
      status: response.status,
    });
  }

  private async getPullRequest(
    number: number,
    issueClosedAt: Date | null,
    responses: EndpointResponse[],
  ): Promise<PullRequest> {
    const url = `${this.baseUrl}/repos/${this.owner}/${this.repo}/pulls/${number}`;
    const response = await this.request(url);
    if (response.status === 404) {
      throw new InvalidPullError(number, issueClosedAt);
    }
    const json = await this.readJson(url, response, responses);
    return this.parseGitHubResponse(PullRequestSchema, json, {
      schemaName: "PullRequestSchema",
      url,
      status: response.status,
    });
  }

  async getPullRequestFilesById(number: number): Promise<File[]> {
    return await this.fetchAndParse("files", FileSchema, number);
  }

  private async fetchAndParse<T extends z.ZodTypeAny>(
    endpoint: string,
    schema: T,
    number: number,
    responses?: EndpointResponse[],
    resource: "pulls" | "issues" = "pulls",
  ): Promise<z.output<T>[]> {
    const url = `${this.baseUrl}/repos/${this.owner}/${this.repo}/${resource}/${number}/${endpoint}`;
    return this.fetchCollection(url, schema, responses, `${resource}/${endpoint} item schema`);
  }

  private async fetchCollection<T extends z.ZodTypeAny>(
    baseUrl: string,
    schema: T,
    responses?: EndpointResponse[],
    schemaName = "collection item schema",
  ): Promise<z.output<T>[]> {
    const perPage = 100;
    let page = 1;
    const items: z.output<T>[] = [];

    while (true) {
      const separator = baseUrl.includes("?") ? "&" : "?";
      const url = `${baseUrl}${separator}per_page=${perPage}&page=${page}`;
      const response = await this.request(url);
      const jsonValue = await this.readJson(url, response, responses);
      if (!Array.isArray(jsonValue)) {
        throw new GithubResponseShapeError("array", url, response.status, jsonValue);
      }
      items.push(
        ...jsonValue.map((payload, index) =>
          this.parseGitHubResponse(schema, payload, {
            schemaName,
            url: `${url}#item-${index}`,
            status: response.status,
          }),
        ),
      );
      if (jsonValue.length < perPage) {
        break;
      }

      page++;
    }

    return items;
  }

  async getRateLimit(): Promise<RateLimit> {
    const url = `${this.baseUrl}/rate_limit`;
    const response = await this.request(url);
    return RateLimitSchema.parse(await this.readJson(url, response));
  }

  private async request(url: string, options: RequestInit = {}): Promise<Response> {
    const headers = new Headers(this.getHeaders().headers);
    if (this.credentials) {
      const limit = this.getActiveRateLimit();
      if (limit) throw limit;
      // An injected provider replaces legacy credentials, never falls back to them.
      headers.delete("Authorization");
      const authorization = await this.credentials.getAuthorizationHeader();
      if (!authorization?.trim()) {
        throw new Error("GitHub credential provider returned no authorization.");
      }
      headers.set("Authorization", authorization);
    }
    // Check after refreshing credentials: another request may have been throttled.
    const blocked = this.getActiveRateLimit();
    if (blocked) throw blocked;
    this.requests++;
    const response = await fetch(url, { ...options, headers });
    if (response.status === 403 || response.status === 429) {
      const limit = await RateExceededError.fromResponse(response);
      if (limit) {
        this.recordRateLimit(limit);
        throw limit;
      }
    } else if (response.ok && response.headers.get("x-ratelimit-remaining") === "0") {
      // Keep the last successful response, but don't start another request on this key.
      const reset = Number(response.headers.get("x-ratelimit-reset")) * 1000;
      this.recordRateLimit(new RateExceededError(reset));
    }
    return response;
  }

  private recordRateLimit(limit: RateExceededError): void {
    // Merge deadlines for blocking future requests, not for reporting individual failures.
    const previous = this.getActiveRateLimit();
    this.throttle = new BlockedRequestError(
      Math.max(previous?.retryAt ?? 0, limit.retryAt),
      previous?.secondary || limit.secondary,
    );
  }

  /** Legacy static headers only. Use API methods for provider-backed requests. */
  getHeaders(): RequestInit {
    if (!this.username || !this.token) {
      return {
        headers: {
          Accept: "application/vnd.github+json",
        },
      };
    }
    return {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization:
          "Basic " + Buffer.from(`${this.username}:${this.token}`, "utf8").toString("base64"),
      },
    };
  }

  private parseGitHubResponse<T extends z.ZodTypeAny>(
    schema: T,
    payload: JsonValue,
    context: { schemaName: string; url: string; status: number },
  ): z.output<T> {
    const parsed = schema.safeParse(payload);
    if (parsed.success) {
      return parsed.data;
    }
    throw new GithubResponseParseError(
      context.schemaName,
      context.url,
      context.status,
      payload,
      parsed.error,
    );
  }

  private async readJson(
    url: string,
    response: Response,
    responses?: EndpointResponse[],
  ): Promise<JsonValue> {
    if (!response.ok) {
      const body = await response.text();
      let payload: JsonValue;
      try {
        payload = JSON.parse(body);
      } catch {
        payload = body;
      }
      throw new GithubResponseStatusError(url, response.status, payload);
    }
    const data = await response.json();
    responses?.push({ endpoint: url, response: data, status: response.status });
    return data;
  }
}
