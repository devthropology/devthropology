import { isRouteErrorResponse, Link, useFetcher, useLoaderData, useRouteError } from "react-router";
import { type MetaFunction } from "react-router";
import { Button } from "../components/ui/button";
import { EmptyState } from "../components/ui/EmptyState";
import { ArrowLeft } from "lucide-react";
import { apiBase, authenticatedFetch } from "../config";
import { DataTable } from "../components/ui/data-table";
import { createColumns } from "../components/user-stats/columns";
import { createColumns as createIssueColumns } from "../components/user-issue-reviews/columns";
import type { loader as loadPulls } from "../routes/app.api.users.$userName.stats.pulls";
import type { loader as loadReviews } from "../routes/app.api.users.$userName.stats.reviews";
import { z } from "zod";
import type {
  ComputedUserMetrics,
  ComputedUserMetricValue,
  UserMetricKey,
  UserMonthlyMetrics,
  UserPullStats,
  UserReviewStats,
} from "../../../shared/models";
import {
  ComputedUserMetricsSchema,
  GithubUserSchema,
  UserMonthlyMetricsSchema,
  UserPullStatsSchema,
  UserReviewStatsSchema,
  USER_METRIC_KEYS,
  USER_METRIC_PERIODS,
} from "../../../shared/models";
import { UserMonthlyMetricsChart } from "../components/user-stats/UserMonthlyMetricsChart";
import { formatMetricValue } from "../utils/numberFormat";
import { useEffect, useMemo, useState } from "react";
import { differenceInCalendarDays } from "date-fns";

const ACTIVITY_TABLE_MAX_HEIGHT = "min(62vh, 680px)";

const PAGE_SIZE = 25;

const GithubProfileSchema = GithubUserSchema.omit({ email: true });
type GithubUser = z.infer<typeof GithubProfileSchema>;

const UserStatsSchema = z.object({
  issue_count: z.number(),
  pull_request_count: z.number(),
  merged_pull_count: z.number(),
  open_pull_count: z.number(),
  repo_owner: z.string(),
  repo_name: z.string(),
  first_seen_timestamp: z.string().nullable(),
  last_seen_timestamp: z.string().nullable(),
  user_position: z.number(),
  total_unique_users: z.number(),
});
type UserStatsForUi = z.infer<typeof UserStatsSchema>;

type LoaderData = {
  userName: string;
  repositoryId: string;
  githubUser: GithubUser | null;
  githubUserError: string | null;
  userStats: Promise<UserStatsForUi | null>;
  userMetrics: Promise<ComputedUserMetrics | null>;
  monthlyMetrics: Promise<UserMonthlyMetrics | null>;
  activity: Promise<UserPullStats | UserReviewStats | null>;
};

function hasRepositoryActivity(userStats: UserStatsForUi | null): boolean {
  if (!userStats) {
    return false;
  }

  return Boolean(
    userStats.first_seen_timestamp ||
    userStats.last_seen_timestamp ||
    userStats.issue_count > 0 ||
    userStats.pull_request_count > 0 ||
    userStats.merged_pull_count > 0 ||
    userStats.open_pull_count > 0,
  );
}

export const meta: MetaFunction = () => {
  return [
    { title: "Contributor Details" },
    { name: "description", content: "GitHub Contributor Activity Details" },
  ];
};

async function loadProfile(request: Request, userToken: string, login: string) {
  try {
    const response = await authenticatedFetch(`${apiBase()}/api/github/users/${login}`, userToken, {
      request,
      signal: request.signal,
    });
    if (response.status === 404) {
      throw new Response("GitHub user not found", { status: 404, statusText: "Not Found" });
    }
    if (!response.ok) {
      const body = z
        .object({ error: z.string() })
        .safeParse(await response.json().catch(() => null));
      return {
        githubUser: null,
        githubUserError: body.success
          ? body.data.error
          : `GitHub user request failed with status ${response.status}`,
      };
    }
    const profile = GithubProfileSchema.safeParse(await response.json().catch(() => null));
    return profile.success
      ? { githubUser: profile.data, githubUserError: null }
      : { githubUser: null, githubUserError: "Unable to parse GitHub user response" };
  } catch (error) {
    if (error instanceof Response || request.signal.aborted) throw error;
    console.error("GitHub user request failed", error);
    return { githubUser: null, githubUserError: "Unable to reach GitHub user endpoint" };
  }
}

export async function loadContributorDetailData(
  request: Request,
  userToken: string,
  repositoryId: string,
  userName: string,
): Promise<LoaderData> {
  if (!repositoryId) {
    throw new Error("Repository not selected");
  }

  const login = encodeURIComponent(userName);
  const baseUrl = `${apiBase()}/api/repository/${encodeURIComponent(repositoryId)}/users/${login}`;
  async function load<T>(path: string, schema: z.ZodType<T>): Promise<T | null> {
    try {
      const response = await authenticatedFetch(baseUrl + path, userToken, {
        request,
        signal: request.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return schema.parse(await response.json());
    } catch (error) {
      if (!request.signal.aborted)
        console.error(`Contributor ${path || "stats"} unavailable`, error);
      return null;
    }
  }

  // Only GitHub can decide the route's 404. Stream repository sections independently.
  const userStats = load("", UserStatsSchema);
  const profile = await loadProfile(request, userToken, login);
  const userMetrics = userStats.then((stats) =>
    hasRepositoryActivity(stats) ? load("/stats/metrics", ComputedUserMetricsSchema) : null,
  );
  const monthlyMetrics = userMetrics.then((metrics) =>
    metrics && hasDisplayableMetric(metrics.metrics)
      ? load("/stats/monthly-metrics", UserMonthlyMetricsSchema)
      : null,
  );
  const activity = userStats.then(async (stats) => {
    if (!stats || !hasRepositoryActivity(stats)) return null;
    // Review-only contributors go straight to Reviewed. Otherwise fetch it on demand.
    return stats.pull_request_count > 0
      ? load(`/stats/pulls?limit=${PAGE_SIZE}`, UserPullStatsSchema)
      : load(`/stats/reviews?limit=${PAGE_SIZE}`, UserReviewStatsSchema);
  });
  return { userName, repositoryId, ...profile, userStats, userMetrics, monthlyMetrics, activity };
}

function Header({ backPath }: { backPath: string }) {
  return (
    <div className="mb-8">
      <Link to={backPath}>
        <Button
          variant="ghost"
          className="group flex items-center gap-2 border border-gray-700 bg-transparent px-3 py-2 text-sm font-medium text-gray-300 shadow-none hover:bg-gray-800/60 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4 transition-transform group-hover:-translate-x-0.5" />
          Back to Contributors
        </Button>
      </Link>
    </div>
  );
}

function formatDuration(days: number): string {
  if (days <= 0) {
    return "0 days";
  }

  const years = Math.floor(days / 365);
  const months = Math.floor((days % 365) / 30);
  const remainingDays = days % 30;

  const parts = [];
  if (years > 0) parts.push(`${years} ${years === 1 ? "year" : "years"}`);
  if (months > 0) {
    parts.push(`${months} ${months === 1 ? "month" : "months"}`);
  }
  if (remainingDays > 0) {
    parts.push(`${remainingDays} ${remainingDays === 1 ? "day" : "days"}`);
  }

  return parts.join(", ");
}

function getRelativeDayLabel(days: number): string {
  if (days <= 0) {
    return "today";
  }

  if (days === 1) {
    return "yesterday";
  }

  return `${formatDuration(days)} ago`;
}

function ProfileHeader({
  user,
  githubUserError,
}: {
  user: GithubUser | null;
  githubUserError: string | null;
}) {
  const memberSince = user ? new Date(user.created_at) : null;
  return (
    <div className="flex items-center gap-5">
      {user && (
        <img
          src={user.avatar_url}
          alt={`${user.login}'s profile`}
          className="h-20 w-20 flex-shrink-0 rounded-full border border-gray-800 object-cover shadow-lg sm:h-24 sm:w-24"
        />
      )}
      <div className="min-w-0 flex-1 break-words">
        {user ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <h1 className="text-2xl font-bold leading-tight text-white">
                {user.name || user.login}
              </h1>
              <a
                href={`https://github.com/${user.login}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-blue-400 hover:text-blue-300"
              >
                @{user.login}
              </a>
            </div>
            {user.location && <p className="text-gray-300">Location: {user.location}</p>}
            {user.company && <p className="text-gray-300">Company: {user.company}</p>}
            {memberSince && (
              <p className="text-gray-300">
                GitHub member since: {memberSince.toLocaleDateString()}
              </p>
            )}
          </div>
        ) : (
          <div className="rounded-lg border border-yellow-700 bg-yellow-900 p-4 text-yellow-100">
            <p className="font-semibold">GitHub profile unavailable</p>
            <p className="text-sm">
              {githubUserError ?? "We couldn't load this GitHub profile right now."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function RepositoryActivity({ userStats }: { userStats: UserStatsForUi }) {
  const firstSeen = userStats.first_seen_timestamp
    ? new Date(userStats.first_seen_timestamp)
    : null;
  const lastSeen = userStats.last_seen_timestamp ? new Date(userStats.last_seen_timestamp) : null;
  const { user_position: userPosition, total_unique_users: totalUniqueUsers } = userStats;
  const active = hasRepositoryActivity(userStats);
  const now = new Date();
  const firstSeenDays = firstSeen ? Math.max(0, differenceInCalendarDays(now, firstSeen)) : null;
  const lastSeenDays = lastSeen ? Math.max(0, differenceInCalendarDays(now, lastSeen)) : null;

  function getOrdinalSuffix(n: number): string {
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return s[(v - 20) % 10] || s[v] || s[0];
  }

  return (
    <div className="mt-6 border-t border-gray-700 pt-4">
      <h2 className="text-xl font-semibold text-white mb-2">
        {active ? "Repository Activity" : "No Repository Activity"}
      </h2>
      <div className="space-y-2">
        {firstSeen && firstSeenDays !== null && (
          <p className="text-gray-300">
            First Seen: {firstSeen.toLocaleDateString()} ({getRelativeDayLabel(firstSeenDays)})
          </p>
        )}
        {lastSeen && lastSeenDays !== null && (
          <p className="text-gray-300">
            Last Seen: {lastSeen.toLocaleDateString()} ({getRelativeDayLabel(lastSeenDays)})
          </p>
        )}
        {userPosition > 0 && (
          <p className="text-gray-300">
            {userPosition.toLocaleString()}
            {getOrdinalSuffix(userPosition)} contributor to join (
            {totalUniqueUsers.toLocaleString()} total)
          </p>
        )}
        {active && (
          <>
            <p className="text-gray-300">
              PR Merge Rate:{" "}
              {userStats.pull_request_count > 0
                ? ((userStats.merged_pull_count / userStats.pull_request_count) * 100).toFixed(1)
                : 0}
              % ({userStats.merged_pull_count.toLocaleString()} of{" "}
              {userStats.pull_request_count.toLocaleString()})
            </p>
            {userStats.issue_count > 0 && (
              <p className="text-gray-300">
                Issues Created: {userStats.issue_count.toLocaleString()}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const METRIC_DISPLAY_CONFIG = [
  { key: USER_METRIC_KEYS.PRS_MERGED, label: "Merged PRs" },
  { key: USER_METRIC_KEYS.LINES_MODIFIED, label: "Lines Modified" },
  { key: USER_METRIC_KEYS.PRS_REVIEWED, label: "PRs Reviewed" },
  { key: USER_METRIC_KEYS.PR_COMMENTS_ADDED, label: "PR Comments" },
] as const;

const METRIC_PERIOD_COLUMNS = [
  { key: USER_METRIC_PERIODS.ONE_MONTH, label: "1 Month" },
  { key: USER_METRIC_PERIODS.THREE_MONTHS, label: "3 Months" },
  { key: USER_METRIC_PERIODS.ONE_YEAR, label: "1 Year" },
  { key: USER_METRIC_PERIODS.ALL_TIME, label: "All Time" },
] as const;

function hasDisplayableMetric(metrics: ComputedUserMetrics["metrics"]): boolean {
  return METRIC_DISPLAY_CONFIG.some((config) => {
    const entry = metrics[config.key];
    if (!entry) return false;
    return METRIC_PERIOD_COLUMNS.some((period) => entry[period.key]);
  });
}

function getDefaultMetric(metrics: ComputedUserMetrics["metrics"]): UserMetricKey {
  for (const config of METRIC_DISPLAY_CONFIG) {
    const entry = metrics[config.key];
    if (!entry) continue;
    const allTime = entry[USER_METRIC_PERIODS.ALL_TIME];
    if (allTime && allTime.value > 0) return config.key as UserMetricKey;
  }
  return USER_METRIC_KEYS.PRS_MERGED as UserMetricKey;
}

function UserMetricsTable({
  metrics,
  selectedMetric,
  onSelectMetric,
}: {
  metrics: ComputedUserMetrics;
  selectedMetric: UserMetricKey;
  onSelectMetric: (key: UserMetricKey) => void;
}) {
  return (
    <div className="w-full">
      <div className="overflow-x-auto rounded-lg border border-gray-800 bg-gray-900/60">
        <table className="min-w-full divide-y divide-gray-800">
          <thead className="bg-gray-800/70">
            <tr>
              <th
                scope="col"
                className="py-2.5 pl-3 pr-2 text-left text-xs font-semibold text-gray-200 sm:py-3 sm:pl-4 sm:pr-3 sm:text-base"
              >
                Metric
              </th>
              {METRIC_PERIOD_COLUMNS.map((column) => (
                <th
                  scope="col"
                  key={column.key}
                  className="px-2 py-2.5 text-right text-xs font-semibold text-gray-200 sm:px-4 sm:py-3 sm:text-base"
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-800">
            {METRIC_DISPLAY_CONFIG.map((config) => {
              const row = metrics.metrics[config.key];
              if (!row) {
                return null;
              }
              const hasValues = METRIC_PERIOD_COLUMNS.some((column) => row[column.key]);
              if (!hasValues) {
                return null;
              }

              const isSelected = selectedMetric === config.key;

              return (
                <tr
                  key={config.key}
                  onClick={() => onSelectMetric(config.key as UserMetricKey)}
                  className={`cursor-pointer transition-colors duration-150 ${
                    isSelected
                      ? "bg-blue-900/40 border-l-2 border-l-blue-400"
                      : "odd:bg-gray-900 even:bg-gray-900/70 hover:bg-gray-800/80"
                  }`}
                >
                  <th
                    scope="row"
                    className={`py-2.5 pl-3 pr-2 text-left text-xs font-medium sm:py-3 sm:pl-4 sm:pr-3 sm:text-base ${
                      isSelected ? "text-blue-200" : "text-gray-100"
                    }`}
                  >
                    {config.label}
                  </th>
                  {METRIC_PERIOD_COLUMNS.map((column) => (
                    <td
                      key={column.key}
                      className={`px-2 py-2.5 text-right text-xs sm:px-4 sm:py-3 sm:text-base ${
                        isSelected ? "text-blue-100" : "text-gray-100"
                      }`}
                    >
                      {formatMetricCell(row[column.key])}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function formatMetricCell(metric?: ComputedUserMetricValue) {
  if (!metric) {
    return "-";
  }

  const valueText = formatMetricValue(metric.value);
  if (metric.rank === null || metric.rank === undefined) {
    return valueText;
  }

  const rankText = metric.rank.toLocaleString();
  return (
    <div className="flex flex-col items-end">
      <span className="leading-none">{valueText}</span>
      <span className="text-[10px] opacity-60 mt-1 font-normal leading-none sm:text-xs">
        (#{rankText})
      </span>
    </div>
  );
}

type TabOption = "created" | "reviewed";

function SegmentedControl({
  activeTab,
  onTabChange,
}: {
  activeTab: TabOption;
  onTabChange: (tab: TabOption) => void;
}) {
  return (
    <div className="flex gap-1 p-1 bg-gray-800 rounded-lg w-fit">
      <button
        onClick={() => onTabChange("created")}
        className={`px-6 py-2 rounded-md font-medium transition-all duration-200 ${
          activeTab === "created"
            ? "bg-blue-600 text-white shadow-md"
            : "text-gray-300 hover:text-white hover:bg-gray-700"
        }`}
      >
        Created
      </button>
      <button
        onClick={() => onTabChange("reviewed")}
        className={`px-6 py-2 rounded-md font-medium transition-all duration-200 ${
          activeTab === "reviewed"
            ? "bg-blue-600 text-white shadow-md"
            : "text-gray-300 hover:text-white hover:bg-gray-700"
        }`}
      >
        Reviewed
      </button>
    </div>
  );
}

// React can hold a Suspense reveal for ~300ms on client navigation, even
// for a cache hit. Subscribe to the router's streamed data without delaying
// other sections, and ignore a late response after a navigation.
function useStreamed<T>(promise: Promise<T | null>) {
  const [result, setResult] = useState<{ promise: Promise<T | null>; value: T | null }>();
  useEffect(() => {
    let current = true;
    const settle = (value: T | null) => {
      if (current) setResult({ promise, value });
    };
    void promise.then(settle, () => settle(null));
    return () => {
      current = false;
    };
  }, [promise]);
  return result?.promise === promise ? result.value : undefined;
}

function MetricsSection({
  metrics,
  monthly,
}: {
  metrics: ComputedUserMetrics;
  monthly: LoaderData["monthlyMetrics"];
}) {
  const monthlyMetrics = useStreamed(monthly);
  const [selectedMetric, setSelectedMetric] = useState(() => getDefaultMetric(metrics.metrics));
  if (!hasDisplayableMetric(metrics.metrics)) return null;

  return (
    <div className="mt-8">
      <h2 className="text-xl font-semibold mb-4">User Stats</h2>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,55fr)_minmax(0,45fr)]">
        <div className="min-w-0">
          <UserMetricsTable
            metrics={metrics}
            selectedMetric={selectedMetric}
            onSelectMetric={setSelectedMetric}
          />
        </div>
        <div className="min-w-0 flex flex-col rounded-lg border border-gray-800 bg-gray-900/60 p-4">
          <div className="h-64 sm:h-72 xl:h-auto xl:flex-1">
            {monthlyMetrics === null ? (
              <EmptyState message="Unable to load monthly data." />
            ) : (
              <UserMonthlyMetricsChart
                data={monthlyMetrics ?? null}
                selectedMetric={selectedMetric}
                isLoading={monthlyMetrics === undefined}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function useActivityRows<T>(
  initial: T[] | undefined,
  page: T[] | undefined,
  offset: number | undefined,
) {
  const [rows, setRows] = useState(initial);
  useEffect(() => {
    // A fetcher can revalidate the same page. Replace it rather than appending twice.
    if (page && offset !== undefined) {
      setRows((previous) => [...(previous?.slice(0, offset) ?? []), ...page]);
    }
  }, [page, offset]);
  return { rows, hasMore: (page ?? initial)?.length === PAGE_SIZE };
}

function ActivitySection({
  stats,
  initial,
  userName,
  repositoryId,
}: {
  stats: UserStatsForUi;
  initial: UserPullStats | UserReviewStats | null;
  userName: string;
  repositoryId: string;
}) {
  const created = initial && "recentPulls" in initial ? initial.recentPulls : undefined;
  const reviewed = initial && "recentReviews" in initial ? initial.recentReviews : undefined;
  const [activeTab, setActiveTab] = useState<TabOption>(
    stats.pull_request_count === 0 && reviewed?.length !== 0 ? "reviewed" : "created",
  );
  const pullsFetcher = useFetcher<typeof loadPulls>();
  const reviewsFetcher = useFetcher<typeof loadReviews>();
  const pulls = useActivityRows(
    stats.pull_request_count === 0 ? [] : created,
    pullsFetcher.data?.recentPulls,
    pullsFetcher.data?.offset,
  );
  const reviews = useActivityRows(
    reviewed,
    reviewsFetcher.data?.recentReviews,
    reviewsFetcher.data?.offset,
  );

  const repoOwner = stats.repo_owner;
  const repoName = stats.repo_name;
  const pullColumns = useMemo(() => createColumns({ repoOwner, repoName }), [repoOwner, repoName]);
  const reviewColumns = useMemo(
    () => createIssueColumns({ repoOwner, repoName, repoRef: repositoryId }),
    [repoOwner, repoName, repositoryId],
  );

  function loadPage(tab: TabOption) {
    const isCreated = tab === "created";
    const fetcher = isCreated ? pullsFetcher : reviewsFetcher;
    if (fetcher.state !== "idle") return;
    const offset = (isCreated ? pulls : reviews).rows?.length ?? 0;
    const query = new URLSearchParams({
      repositoryId,
      limit: String(PAGE_SIZE),
      offset: String(offset),
    });
    void fetcher.load(
      `/app/api/users/${encodeURIComponent(userName)}/stats/${isCreated ? "pulls" : "reviews"}?${query}`,
    );
  }

  function changeTab(tab: TabOption) {
    if (tab === activeTab) return;
    setActiveTab(tab);
    if (tab === "reviewed" && !reviews.rows) loadPage(tab);
  }

  const isCreated = activeTab === "created";
  const current = isCreated ? pulls : reviews;
  const fetcher = isCreated ? pullsFetcher : reviewsFetcher;
  const loading = fetcher.state !== "idle";
  const failed =
    !loading && (fetcher.data === null || (initial === null && !current.rows && !fetcher.data));
  const tableProps = {
    maxHeight: ACTIVITY_TABLE_MAX_HEIGHT,
    showCustomHorizontalScrollbar: true,
    virtualizeRows: true,
    resetScrollOnDataChange: false,
    onScrollNearEnd: current.hasMore
      ? () => {
          if (!failed) loadPage(activeTab);
        }
      : undefined,
    isLoadingMore: loading,
  };
  const label = isCreated ? "pull requests" : "issue reviews";
  return (
    <div className="mt-8 flex-1 min-w-0 flex flex-col min-h-0">
      <div className="flex flex-wrap items-center gap-4 mb-5 flex-shrink-0">
        <h2 className="text-xl font-semibold">Pull Request Activity</h2>
        <SegmentedControl activeTab={activeTab} onTabChange={changeTab} />
      </div>
      <div className="flex-1 min-h-0 min-w-0">
        {isCreated && pulls.rows?.length ? (
          <DataTable key="created" columns={pullColumns} data={pulls.rows} {...tableProps} />
        ) : !isCreated && reviews.rows?.length ? (
          <DataTable key="reviewed" columns={reviewColumns} data={reviews.rows} {...tableProps} />
        ) : !failed ? (
          <EmptyState message={!current.rows ? `Loading ${label}...` : `No ${label} found`} />
        ) : null}
        {failed && (
          <div role="alert" className="flex items-center justify-center gap-3 py-4">
            Unable to load {label}.
            <Button variant="ghost" onClick={() => loadPage(activeTab)}>
              Retry
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function RepositorySections({ loaderData }: { loaderData: LoaderData }) {
  const stats = useStreamed(loaderData.userStats);
  const metrics = useStreamed(loaderData.userMetrics);
  const activity = useStreamed(loaderData.activity);

  if (stats === undefined) {
    return (
      <div role="status" className="mt-6">
        Loading repository activity...
      </div>
    );
  }
  if (!stats) {
    return (
      <EmptyState message="Unable to load user data. Please check your connection and try again." />
    );
  }

  return (
    <>
      <RepositoryActivity userStats={stats} />
      {hasRepositoryActivity(stats) && (
        <>
          {metrics === undefined ? (
            <div role="status" className="mt-8 h-72">
              Loading computed metrics...
            </div>
          ) : metrics ? (
            <MetricsSection metrics={metrics} monthly={loaderData.monthlyMetrics} />
          ) : (
            <EmptyState message="Unable to load computed metrics." />
          )}
          {activity === undefined ? (
            <div role="status" className="mt-8">
              Loading pull request activity...
            </div>
          ) : (
            <ActivitySection
              stats={stats}
              initial={activity}
              userName={loaderData.userName}
              repositoryId={loaderData.repositoryId}
            />
          )}
        </>
      )}
    </>
  );
}

export function ContributorDetailPage({
  loaderData,
  buildBackPath,
}: {
  loaderData: LoaderData;
  buildBackPath: () => string;
}) {
  const { githubUser, githubUserError, repositoryId, userName } = loaderData;
  return (
    <div className="flex-1 min-w-0 flex flex-col font-sans text-white">
      <Header backPath={buildBackPath()} />
      <ProfileHeader user={githubUser} githubUserError={githubUserError} />
      <RepositorySections key={`${repositoryId}:${userName}`} loaderData={loaderData} />
    </div>
  );
}

export function ContributorDetailErrorBoundary({ backPath }: { backPath: string }) {
  const error = useRouteError();

  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <div className="flex-1 min-w-0 flex flex-col font-sans text-white">
        <Header backPath={backPath} />
        <div className="flex-1 min-h-0 flex items-center justify-center">
          <div className="w-full max-w-2xl rounded-lg border border-white/10 bg-slate-950/70 px-8 py-12 text-center">
            <div className="text-6xl font-black tracking-tight text-white">404</div>
            <h1 className="mt-4 text-2xl font-semibold text-white">GitHub user not found</h1>
            <p className="mt-3 text-gray-300">
              This contributor page doesn&apos;t exist because the GitHub username couldn&apos;t be
              found.
            </p>
          </div>
        </div>
      </div>
    );
  }

  throw error;
}

export { ContributorDetailErrorBoundary as ErrorBoundary };

export function ContributorDetailsRoute({ backPath }: { backPath: string }) {
  const loaderData = useLoaderData<LoaderData>();

  return <ContributorDetailPage loaderData={loaderData} buildBackPath={() => backPath} />;
}
