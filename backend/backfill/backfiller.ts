import {
  GithubArchiveError,
  type GithubArchive,
} from "../features/githubArchive/githubArchiveTypes.ts";
import { IRepository, PostgresRepository } from "../repository/repository.ts";
import { GhApi, type FetchedIssue } from "../api/ghApi.ts";
import { FileSystemService } from "../services/fileSystemService.ts";
import { RateExceededError } from "../models/errors/RateExceededError.ts";
import { GithubUserFetchError } from "../models/errors/GithubUserFetchError.ts";
import { computePullRequestEnhancedStats } from "./pullRequestEnhancedStats.ts";
import { HydratedIssue } from "../models/gh/issue.ts";
import { State } from "../models/gh/state.ts";
import { NotFound } from "../models/errors/notFound.ts";
import { InvalidPullError } from "../models/errors/InvalidPullError.ts";
import { IssueType } from "../models/gh/issueType.ts";
import { UNKNOWN_USER } from "../models/gh/user.ts";
import { IssueMoved } from "../models/errors/IssueMoved.ts";
import { IssueDeleted } from "../models/errors/IssueDeleted.ts";
import { ProblematicIssueType } from "../models/ProblematicIssueType.ts";
import { ComputedUserMetricsRepository } from "../repository/computedUserMetricsRepository.ts";
import { RELATIONSHIP_PERIODS } from "../repository/userRelationshipRepository.ts";
import { UserRelationshipService } from "../services/userRelationshipService.ts";
import { toGithubUserProfileSnapshot } from "../util/githubUserProfile.ts";
import prettyMilliseconds from "pretty-ms";
import { PostgresTeamRepository } from "../repository/postgresTeamRepository.ts";
import { TrendsRepository } from "../features/trends/trendsRepository.ts";
import { RepositoryContributorsRepository } from "../features/repositoryContributors/repositoryContributorsRepository.ts";

// Bound both GitHub fan-out and the number of hydrated issues held in memory.
const ISSUE_FETCH_CONCURRENCY = 2;

interface PreparedIssue extends FetchedIssue {
  fetchedAt: string;
  fetchMs: number;
  message?: string;
}

export type BackfillLogLevel = "info" | "error";

export interface BackfillLogEvent {
  level: BackfillLogLevel;
  message: string;
  timestamp: string;
}

export type PullRequestSyncOptions = { count: number } & (
  | { mode: "LATEST" | "LAST_SEEN" }
  | { mode: "LATEST_PULL_REQUESTS"; startIssueNumber?: number }
);

export interface BackfillProgress {
  requestedCount: number;
  processedCount: number;
  readonly hitRateLimit: boolean;
  rateLimit?: RateExceededError;
  nextStartIssueNumber: number | null;
  interruption?: Error;
}

// Simple hook for streaming log output today. We can extend this to
// structured metrics (remaining API quota, etc.) without changing callers.
export interface BackfillerOptions {
  archive?: GithubArchive;
  silent?: boolean;
  onLog?: (event: BackfillLogEvent) => void;
  computedUserMetricsRepository?: ComputedUserMetricsRepository;
  userRelationshipService?: UserRelationshipService;
  teamRepository?: PostgresTeamRepository;
  trendsRepository?: TrendsRepository;
  repositoryContributorsRepository?: RepositoryContributorsRepository;
}

export function formatError(error: Error, seen: Set<Error> = new Set()): string {
  if (seen.has(error)) {
    return `[Circular ${error.name}]`;
  }
  seen.add(error);

  const label = error.message ? `${error.name}: ${error.message}` : error.name;
  const details: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(error)) {
    if (key === "name" || key === "message" || key === "stack") {
      continue;
    }
    details[key] = value;
  }
  if (error.cause !== undefined) {
    details.cause = error.cause instanceof Error ? formatError(error.cause, seen) : error.cause;
  }
  if (Object.keys(details).length === 0) {
    return label;
  }
  try {
    return `${label} ${JSON.stringify(details)}`;
  } catch {
    return label;
  }
}

export function formatLogArgs(args: unknown[]): string {
  return args
    .map((arg) => {
      if (typeof arg === "string") {
        return arg;
      }
      if (arg instanceof Error) {
        return formatError(arg);
      }

      try {
        return JSON.stringify(arg);
      } catch {
        return String(arg);
      }
    })
    .join(" ");
}

export class Backfiller {
  private api: GhApi;
  private repo: IRepository;
  private fileSystemService?: FileSystemService;
  private computedUserMetricsRepository?: ComputedUserMetricsRepository;
  private userRelationshipService?: UserRelationshipService;
  private teamRepository?: PostgresTeamRepository;
  private trendsRepository?: TrendsRepository;
  private repositoryContributorsRepository?: RepositoryContributorsRepository;
  private archive?: GithubArchive;
  private silent = false;
  private logListener?: (event: BackfillLogEvent) => void;

  constructor(ghApi: GhApi, repo: IRepository, options?: BackfillerOptions) {
    this.api = ghApi;
    this.repo = repo;
    this.archive = options?.archive;
    this.silent = options?.silent ?? false;
    this.logListener = options?.onLog;
    this.computedUserMetricsRepository = options?.computedUserMetricsRepository;
    this.userRelationshipService = options?.userRelationshipService;
    this.teamRepository = options?.teamRepository;
    this.trendsRepository = options?.trendsRepository;
    this.repositoryContributorsRepository = options?.repositoryContributorsRepository;

    // Always create FileSystemService - persistence will only work for PostgreSQL
    // NOTE: Cache and fallback computation disabled for testing database performance
    this.fileSystemService = new FileSystemService(repo, {
      log: (...args: unknown[]) => this.log(...args),
      warn: (...args: unknown[]) => this.log(...args),
      error: (...args: unknown[]) => this.logError(...args),
    });

    if (repo instanceof PostgresRepository && !this.computedUserMetricsRepository) {
      throw new Error("ComputedUserMetricsRepository must be provided for PostgreSQL backfills");
    }

    if (repo instanceof PostgresRepository && !this.trendsRepository) {
      throw new Error("TrendsRepository must be provided for PostgreSQL backfills");
    }
  }

  private log(...args: unknown[]): void {
    if (!this.silent) {
      console.log(...args);
    }
    this.emitLog("info", args);
  }

  private logError(...args: unknown[]): void {
    if (!this.silent) {
      console.error(...args);
    }
    this.emitLog("error", args);
  }

  private formatDuration(durationMs: number): string {
    return prettyMilliseconds(durationMs);
  }

  private async timeOperation<T>(
    label: string,
    operation: () => Promise<T>,
    timings: Map<string, number>,
  ): Promise<T> {
    const start = Date.now();
    const result = await operation();
    const duration = Date.now() - start;
    timings.set(label, duration);
    this.log(`${label} completed in ${this.formatDuration(duration)}`);
    return result;
  }

  private printTimingSummary(
    name: string,
    totalElapsed: number,
    timings: Map<string, number>,
  ): void {
    const entries = [...timings.entries(), ["Total", totalElapsed] as const];

    let longestKeyLength = 0;
    for (const [key] of entries) {
      if (key.length > longestKeyLength) {
        longestKeyLength = key.length;
      }
    }

    const spacesBetween = longestKeyLength + 4;
    const lines: string[] = [];
    lines.push(`${name}:`);
    for (const [key, value] of entries) {
      const msg = `  ${key}${" ".repeat(spacesBetween - key.length)}${this.formatDuration(value)}`;
      lines.push(msg);
    }

    this.log(lines.join("\n"));
  }

  private emitLog(level: BackfillLogLevel, args: unknown[]): void {
    if (!this.logListener) {
      return;
    }

    try {
      const message = formatLogArgs(args);
      this.logListener({
        level,
        message,
        timestamp: new Date().toISOString(),
      });
    } catch (listenerError) {
      console.error("Backfiller log listener error", listenerError);
    }
  }

  private async runPostProcessing(timingSummary: Map<string, number>): Promise<void> {
    if (!(this.repo instanceof PostgresRepository)) {
      return;
    }

    const postgresRepo = this.repo;
    const repoId = await postgresRepo.getRepositoryId(this.api.owner, this.api.repo);
    const parallelTasks: Promise<unknown>[] = [
      this.timeOperation(
        "Repository overview",
        () => postgresRepo.updateRepositoryOverview(repoId),
        timingSummary,
      ),
    ];

    if (this.computedUserMetricsRepository) {
      parallelTasks.push(
        this.timeOperation(
          "Computed user metrics",
          () => this.computedUserMetricsRepository!.recomputeAllMetricsForRepository(repoId),
          timingSummary,
        ),
      );

      parallelTasks.push(
        this.timeOperation(
          "Computed pull request metrics",
          () =>
            this.computedUserMetricsRepository!.recomputePullRequestMetricsForRepository(repoId),
          timingSummary,
        ),
      );
    }

    if (this.fileSystemService) {
      parallelTasks.push(
        this.timeOperation(
          "Filesystem persistence",
          () => this.fileSystemService!.computeAndStore(repoId),
          timingSummary,
        ),
      );
    }

    if (this.userRelationshipService) {
      parallelTasks.push(
        this.timeOperation(
          "User relationships",
          async () => {
            for (const period of RELATIONSHIP_PERIODS) {
              await this.userRelationshipService!.recomputeForRepository(repoId, period);
            }
          },
          timingSummary,
        ),
      );
    }

    parallelTasks.push(
      this.timeOperation(
        "Trends monthly",
        () => this.trendsRepository!.recomputeMonthlyForRepository(repoId),
        timingSummary,
      ),
    );

    if (this.repositoryContributorsRepository) {
      parallelTasks.push(
        this.timeOperation(
          "Repository contributors",
          () => this.repositoryContributorsRepository!.recomputeForRepository(repoId),
          timingSummary,
        ),
      );
    }

    await Promise.all(parallelTasks);
  }

  async syncPullRequests(options: PullRequestSyncOptions): Promise<BackfillProgress> {
    const startedAt = Date.now();
    const initialRequests = this.api.requestCount;
    const timings = new Map<string, number>();
    let outcome: { ok: true; progress: BackfillProgress } | { ok: false; error: unknown };
    try {
      outcome = { ok: true, progress: await this.runPullRequestSync(options, timings) };
    } catch (error) {
      outcome = { ok: false, error };
    }

    // Finalize on success or failure, without replacing an original sync error.
    if (this.archive) {
      const uploadStartedAt = Date.now();
      try {
        const uploaded = await this.archive.uploadPending();
        timings.set("Archive upload", Date.now() - uploadStartedAt);
        if (uploaded > 0) {
          this.log(
            `Uploaded ${uploaded} GitHub archives to S3/R2 in ${this.formatDuration(Date.now() - uploadStartedAt)}`,
          );
        }
      } catch (error) {
        this.logError(
          `${outcome.ok ? "Sync processing completed; " : ""}GitHub archive upload failed after ${this.formatDuration(Date.now() - uploadStartedAt)}; pending files retained`,
          error,
        );
        if (outcome.ok) throw error;
      }
    }
    if (!outcome.ok) throw outcome.error;
    const elapsed = Date.now() - startedAt;
    const throughput = (outcome.progress.processedCount * 1000) / Math.max(1, elapsed);
    this.printTimingSummary("Sync summary", elapsed, timings);
    this.log(
      `GitHub requests: ${this.api.requestCount - initialRequests} | Throughput: ${throughput.toFixed(2)} issues/s`,
    );
    return outcome.progress;
  }

  private async prepareSync(options: PullRequestSyncOptions) {
    const { count, mode } = options;
    if (mode === "LAST_SEEN") {
      this.log("Loading lowest synced issue from database...");
      const startedAt = Date.now();
      const lowest = await this.repo.getLowestIssueId();
      const duration = this.formatDuration(Date.now() - startedAt);
      if (lowest > 1) {
        this.log(
          `Resuming backward from #${lowest - 1} (up to ${count.toLocaleString()} issues, loaded in ${duration})...`,
        );
      } else if (lowest === 0) {
        this.log(`No issues synced yet (loaded in ${duration})`);
      } else {
        this.log(`No earlier issues to sync before #${lowest} (loaded in ${duration})`);
      }
      return { start: lowest - 1, skip: new Set<number>() };
    }

    let latestIssue = mode === "LATEST_PULL_REQUESTS" ? options.startIssueNumber : undefined;
    if (latestIssue === undefined) {
      this.log("Fetching latest issue number from GitHub...");
      const latestIssueStart = Date.now();
      latestIssue = await this.api.getMostRecentIssue();
      this.log(
        `Latest issue on GitHub: #${latestIssue} (${this.formatDuration(Date.now() - latestIssueStart)})`,
      );
    }

    this.log("Loading previously synced issues from database...");
    const loadSyncedStart = Date.now();
    const closedIssues = await this.repo.getClosedIssues();
    const processed = new Set<number>(closedIssues);

    const loadedParts = [`${closedIssues.length.toLocaleString()} closed issues`];
    if (mode === "LATEST_PULL_REQUESTS") {
      const openNonPullRequests = await this.repo.getOpenNonPullRequestIssues();
      for (const issueId of openNonPullRequests) {
        processed.add(issueId);
      }
      loadedParts.push(`${openNonPullRequests.length.toLocaleString()} open non-PR issues`);
    }
    this.log(
      `Loaded ${loadedParts.join(" and ")} (${this.formatDuration(Date.now() - loadSyncedStart)})`,
    );
    this.log(`Syncing backward from #${latestIssue} (up to ${count.toLocaleString()} issues)...`);
    return { start: latestIssue, skip: processed };
  }

  private async runPullRequestSync(
    options: PullRequestSyncOptions,
    timings: Map<string, number>,
  ): Promise<BackfillProgress> {
    const preparing = Date.now();
    const startingLimit = await this.printRateLimit(true);
    const { start, skip } = await this.prepareSync(options);
    timings.set("Preparation", Date.now() - preparing);
    const progress: BackfillProgress = {
      requestedCount: options.count,
      processedCount: 0,
      get hitRateLimit() {
        return this.rateLimit !== undefined;
      },
      nextStartIssueNumber: null,
    };

    let cursor = start;
    let nextToLog = start;
    let skipped = 0;
    let fetching = 0;
    let persisting = 0;
    while (cursor > 0 && progress.processedCount < options.count && !progress.interruption) {
      const batch: number[] = [];
      const size = Math.min(ISSUE_FETCH_CONCURRENCY, options.count - progress.processedCount);
      while (cursor > 0 && batch.length < size) {
        if (!skip.has(cursor)) batch.push(cursor);
        cursor--;
      }

      // Measure batch wall time, not the sum of overlapping request durations.
      const fetchStart = Date.now();
      const results = await Promise.allSettled(batch.map((number) => this.fetchIssue(number)));
      fetching += Date.now() - fetchStart;

      // Only commit a contiguous prefix. LAST_SEEN resumes below the lowest
      // stored number, and cron retries the interrupted number with a new key.
      const persistStart = Date.now();
      for (const [index, result] of results.entries()) {
        const number = batch[index];
        skipped += this.logSkipped(nextToLog, number);
        nextToLog = number - 1;
        try {
          if (result.status === "rejected") throw result.reason;
          await this.persistIssue(result.value);
          progress.processedCount++;
        } catch (error) {
          if (error instanceof GithubArchiveError) throw error;
          // Cron needs the whole batch's throttle, but the first gap determines
          // the error shown to the user and the issue to retry.
          // A successful response can also consume the last request on this key.
          progress.rateLimit =
            RateExceededError.fromSettled(results) ?? this.api.getActiveRateLimit();
          const action = result.status === "rejected" ? "fetch" : "insert";
          progress.interruption =
            error instanceof RateExceededError
              ? error
              : new Error(`Could not ${action} issue #${number}`);
          progress.nextStartIssueNumber = number;
          this.logError(`Stopping at issue #${number}:`, error);
          break;
        }
      }
      persisting += Date.now() - persistStart;
    }
    if (!progress.interruption) skipped += this.logSkipped(nextToLog, cursor);
    timings.set("GitHub fetch (batches)", fetching);
    timings.set("Persistence (incl. disk archive)", persisting);

    const timingStart = Date.now();
    const timingSummary = new Map<string, number>();
    await this.timeOperation(
      "User activity update",
      () => this.repo.updateUserActivity(),
      timingSummary,
    );
    await this.runPostProcessing(timingSummary);

    const postProcessing = Date.now() - timingStart;
    timings.set("Post-processing", postProcessing);
    this.printTimingSummary("Post-processing", postProcessing, timingSummary);

    if (!progress.interruption && !this.api.getActiveRateLimit()) {
      // A final quota probe must never make cron replay committed work.
      const quotaStart = Date.now();
      try {
        const endLimit = await this.printRateLimit();
        timings.set("Final quota check", Date.now() - quotaStart);
        this.log("Rate limit used: " + (startingLimit - endLimit));
      } catch (error) {
        this.logError("Unable to read final GitHub quota:", error);
        if (error instanceof RateExceededError && error.secondary) {
          progress.interruption = error;
          progress.rateLimit = error;
        }
      }
    }
    this.log(`Records processed: ${progress.processedCount} Skipped: ${skipped}`);
    return progress;
  }

  private logSkipped(first: number, stop: number): number {
    const count = first - stop;
    if (count === 1) this.log(`Skipped issue ${first}`);
    if (count > 1) this.log(`Skipped issues: ${first} - ${stop + 1} (${count})`);
    return count;
  }

  private async fetchIssue(num: number): Promise<PreparedIssue> {
    const start = Date.now();
    const fetchedAt = new Date(start).toISOString();
    try {
      const fetched = await this.api.getFullIssue(num);
      return { ...fetched, fetchedAt, fetchMs: Date.now() - start };
    } catch (e) {
      let issue: HydratedIssue;
      let message: string;
      if (e instanceof NotFound) {
        issue = this.buildProblematicIssue(ProblematicIssueType.NOT_FOUND, num);
        message = "Could not find issue for " + num + " assuming discussion";
      } else if (e instanceof InvalidPullError) {
        issue = this.buildProblematicIssue(
          ProblematicIssueType.PULL_REQUEST_NOT_FOUND,
          num,
          e.issueClosedAt,
        );
        message = `Issue #${num} exists, but its pull request returned 404 (pull_request_not_found).`;
      } else if (e instanceof IssueMoved) {
        issue = this.buildProblematicIssue(ProblematicIssueType.MOVED, num);
        message = e.message;
      } else if (e instanceof IssueDeleted) {
        issue = this.buildProblematicIssue(ProblematicIssueType.DELETED, num);
        message = e.message;
      } else {
        throw e;
      }
      return { issue, message, responses: [], fetchedAt, fetchMs: Date.now() - start };
    }
  }

  private async persistIssue({ issue, message, responses, fetchedAt, fetchMs }: PreparedIssue) {
    if (message) this.log(message);
    const timings = new Map([["Fetch", fetchMs]]);
    const start = Date.now();
    await this.repo.insertIssue(issue, computePullRequestEnhancedStats(issue));
    timings.set(`Insert (${issue.state})`, Date.now() - start);

    if (
      this.archive &&
      (issue.type === IssueType.ISSUE ||
        (issue.type === IssueType.PULL_REQUEST && issue.state === State.CLOSED))
    ) {
      const archiveStart = Date.now();
      await this.archive.save({
        number: issue.number,
        type: issue.type === IssueType.PULL_REQUEST ? "pull_request" : "issue",
        fetchedAt,
        responses,
      });
      timings.set("Archive (disk)", Date.now() - archiveStart);
    }

    const options: Intl.DateTimeFormatOptions = {
      month: "2-digit",
      day: "2-digit",
      year: "2-digit",
    };
    const prettyDate = issue.created_at.toLocaleDateString("en-US", options);
    this.printTimingSummary(
      `Issue ${issue.number} (${prettyDate})`,
      fetchMs + Date.now() - start,
      timings,
    );
    this.log();
  }

  private async printRateLimit(requireQuota = false): Promise<number> {
    const rateLimit = await this.api.getRateLimit();
    const resetTime = new Date(rateLimit.rate.reset * 1000);
    const timeLeft = resetTime.getTime() - new Date().getTime();
    this.log(
      "Remaining API calls: " + rateLimit.rate.remaining,
      " Reset: " + resetTime.toLocaleTimeString(),
      ` (${this.formatDuration(Math.max(0, timeLeft))})`,
    );
    if (requireQuota && rateLimit.rate.remaining === 0) {
      throw new RateExceededError(resetTime.getTime());
    }
    return rateLimit.rate.remaining;
  }

  /**
   * Sync GitHub profile snapshots for users that are missing one, still
   * carrying a legacy avatar-only row, or older than the cutoff.
   * No post-processing hooks are triggered.
   */
  async syncGithubProfiles(profileCutoffDate: Date): Promise<void> {
    if (!(this.repo instanceof PostgresRepository)) {
      this.logError("GitHub profile sync requires PostgreSQL");
      return;
    }

    const pgRepo = this.repo as PostgresRepository;
    const usersNeedingProfile = await pgRepo.getUsersNeedingProfileSync(profileCutoffDate);

    await this.syncGithubProfileUsers(
      pgRepo,
      usersNeedingProfile,
      "All users already have GitHub profiles synced after the cutoff",
    );
  }

  async syncUnsyncedGithubProfiles(): Promise<void> {
    if (!(this.repo instanceof PostgresRepository)) {
      this.logError("GitHub profile sync requires PostgreSQL");
      return;
    }

    const pgRepo = this.repo as PostgresRepository;
    const usersNeedingProfile = await pgRepo.getUsersMissingProfileSync();

    await this.syncGithubProfileUsers(
      pgRepo,
      usersNeedingProfile,
      "No missing GitHub profile data to sync",
    );
  }

  private async syncGithubProfileUsers(
    pgRepo: PostgresRepository,
    usersNeedingProfile: Array<{
      user_id: number;
      gh_user_id: number;
      gh_login: string;
    }>,
    emptyMessage: string,
  ): Promise<void> {
    if (usersNeedingProfile.length === 0) {
      this.log(emptyMessage);
      return;
    }

    this.log(`Found ${usersNeedingProfile.length} users needing GitHub profile sync`);

    const startingLimit = await this.printRateLimit();
    let synced = 0;
    let notFound = 0;
    let failed = 0;

    for (const user of usersNeedingProfile) {
      try {
        const profile = await this.api.getUserProfile(user.gh_user_id);
        if (profile.type != null) {
          await pgRepo.updateGithubUserType(user.user_id, user.gh_user_id, profile.type);
        }
        await pgRepo.upsertUserProfile(user.user_id, toGithubUserProfileSnapshot(profile));
        synced++;

        if (synced % 10 === 0 || synced === usersNeedingProfile.length) {
          this.log(`Synced ${synced}/${usersNeedingProfile.length} profiles`);
        }
      } catch (error) {
        if (error instanceof RateExceededError) {
          this.logError(`Rate limit exceeded after syncing ${synced} profiles. Stopping.`);
          break;
        }

        if (error instanceof GithubUserFetchError && error.status === 404) {
          // A 404 can also mean inaccessible. Keep the type and let the
          // cutoff-based refresh retry this null-avatar marker later.
          notFound++;
          await pgRepo.upsertUserProfile(user.user_id, {
            avatar_url: null,
            name: null,
            company: null,
            location: null,
            email: null,
            github_created_at: null,
          });
          continue;
        }

        failed++;
        const msg = error instanceof Error ? error.message : String(error);
        this.logError(`Failed to fetch profile for ${user.gh_login}: ${msg}`);
      }
    }

    const endLimit = this.api.getActiveRateLimit() ? null : await this.printRateLimit();
    const parts = [`${synced} synced`];
    if (notFound > 0) parts.push(`${notFound} not found on GitHub`);
    if (failed > 0) parts.push(`${failed} failed`);
    if (endLimit !== null) parts.push(`${startingLimit - endLimit} API calls used`);
    this.log(`GitHub profile sync complete: ${parts.join(", ")}`);
  }

  async syncGithubTeams(): Promise<void> {
    if (!(this.repo instanceof PostgresRepository)) {
      this.logError("GitHub team sync requires PostgreSQL");
      return;
    }

    if (!this.teamRepository) {
      this.logError("GitHub team sync requires a team repository");
      return;
    }

    const pgRepo = this.repo as PostgresRepository;
    const repositoryId = await pgRepo.getRepositoryId(this.api.owner, this.api.repo);
    const orgTeams = await this.api.getOrgTeams(this.api.owner);

    if (orgTeams.length === 0) {
      this.log(`No GitHub teams found for org ${this.api.owner}`);
      return;
    }

    this.log(`Found ${orgTeams.length} GitHub teams for org ${this.api.owner}`);

    let relevantCount = 0;
    for (const team of orgTeams) {
      const hasRepoAccess = await this.api.teamHasRepositoryAccess(
        this.api.owner,
        team.slug,
        this.api.owner,
        this.api.repo,
      );
      if (!hasRepoAccess) {
        continue;
      }

      relevantCount++;
      this.log(`Syncing team ${team.slug}`);
      const storedTeam = await this.teamRepository.upsertGithubTeam({
        repositoryId,
        name: team.name,
        slug: team.slug,
        ghTeamId: team.id,
        ghOrgLogin: this.api.owner,
      });

      const members = await this.api.getTeamMembers(this.api.owner, team.slug);
      const userMap = await pgRepo.getOrCreateUsers(members);
      await this.teamRepository.replaceGithubTeamMembers(
        repositoryId,
        storedTeam.teamId,
        members.map((member) => ({
          userId: userMap.get(member.id)!,
          role: "member",
        })),
      );
      this.log(`Synced ${members.length} members for team ${team.slug}`);
    }

    this.log(`GitHub team sync complete: ${relevantCount} repository teams synced`);
  }

  private buildProblematicIssue(
    issueType: ProblematicIssueType,
    num: number,
    closedAt: Date | null = null,
  ): HydratedIssue {
    let msg = "ERROR HANDLING PROBLEMATIC ISSUE";
    let issueTypeId = IssueType.UNKNOWN;
    switch (issueType) {
      case ProblematicIssueType.NOT_FOUND:
        msg = "Not Found";
        issueTypeId = IssueType.NOT_FOUND;
        break;
      case ProblematicIssueType.MOVED:
        msg = "Issue has been moved";
        issueTypeId = IssueType.MOVED;
        break;
      case ProblematicIssueType.DELETED:
        msg = "Issue has been deleted";
        issueTypeId = IssueType.DELETED;
        break;
      case ProblematicIssueType.PULL_REQUEST_NOT_FOUND:
        msg = "Pull request not found (GitHub returned 404)";
        issueTypeId = IssueType.PULL_REQUEST_NOT_FOUND;
        break;
    }
    return {
      number: num,
      title: msg,
      body: msg,
      state: State.CLOSED,
      created_at: new Date(0),
      updated_at: new Date(0),
      closed_at: closedAt ?? new Date(0),
      user: UNKNOWN_USER,
      type: issueTypeId,
      hydrated_pull_request: undefined,
    };
  }
}
