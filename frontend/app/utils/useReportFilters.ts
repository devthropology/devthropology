import { useEffect, useMemo, useState } from "react";
import { useNavigation, useSearchParams, type ShouldRevalidateFunctionArgs } from "react-router";
import type { DateRange } from "react-day-picker";
import { formatDateForQuery, getDateRangeFromSearchParams, isSameDateRange } from "./dateRange";
import { parseCommaSeparatedParam } from "./reportTeamFilters";

// The loader needs the date range and team membership, but not the selected users.
export function shouldRevalidateReport({
  currentUrl,
  nextUrl,
  formMethod,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  if (formMethod || currentUrl.pathname !== nextUrl.pathname) return defaultShouldRevalidate;

  const current = new URLSearchParams(currentUrl.search);
  const next = new URLSearchParams(nextUrl.search);
  if (current.get("users") === next.get("users")) return defaultShouldRevalidate;
  current.delete("users");
  next.delete("users");
  return current.toString() === next.toString() ? false : defaultShouldRevalidate;
}

function toggle(values: string[], value: string) {
  return values.includes(value) ? values.filter((v) => v !== value) : [...values, value];
}

type Selection = { users: string[]; teams: string[] };

export function useReportFilters(selectedTeamMembers: string[]) {
  const [params, setParams] = useSearchParams();
  const navigation = useNavigation();
  const startDate = params.get("startDate");
  const endDate = params.get("endDate");
  // A new value tells the date picker to discard any edit still being debounced.
  const dateRange = useMemo(() => getDateRangeFromSearchParams(params), [startDate, endDate]);

  const committed = useMemo(
    () => ({
      users: parseCommaSeparatedParam(params.get("users")),
      teams: parseCommaSeparatedParam(params.get("teams")),
    }),
    [params],
  );
  const [draft, setDraft] = useState<Selection | null>(null);
  const { users: selectedUsers, teams: pendingTeams } = draft ?? committed;

  // Show selections immediately, but don't interrupt a date load with an update
  // based on the previous URL. Only team changes need to fetch membership.
  useEffect(() => {
    if (!draft || navigation.state !== "idle") return;
    const users = draft.users.join(",");
    const teams = draft.teams.join(",");
    const next = new URLSearchParams(params);
    if (users) next.set("users", users);
    else next.delete("users");
    if (teams) next.set("teams", teams);
    else next.delete("teams");

    if (next.toString() === params.toString()) {
      setDraft(null);
      return;
    }
    if (!teams) {
      setParams(next);
      return;
    }

    const timer = setTimeout(() => setParams(next), 800);
    return () => clearTimeout(timer);
  }, [draft, navigation.state, params, setParams]);

  function handleDateRangeChange(range: DateRange) {
    if (!range.from || !range.to || isSameDateRange(dateRange, range)) return;
    const next = new URLSearchParams(params);
    next.set("startDate", formatDateForQuery(range.from));
    next.set("endDate", formatDateForQuery(range.to));
    setParams(next);
  }

  // Team membership belongs to the loaded report, not the pending selection.
  const visibleUsers = selectedUsers.length
    ? selectedUsers
    : committed.teams.length
      ? selectedTeamMembers
      : null;
  return {
    dateRange,
    handleDateRangeChange,
    selectedUsers,
    pendingTeams,
    visibleLogins: visibleUsers && new Set(visibleUsers),
    toggleUser: (login: string) =>
      setDraft((previous) => ({ users: toggle((previous ?? committed).users, login), teams: [] })),
    toggleTeam: (slug: string) =>
      setDraft((previous) => ({ teams: toggle((previous ?? committed).teams, slug), users: [] })),
    clearFilters: () => setDraft({ users: [], teams: [] }),
  };
}
