import { useEffect, useMemo, useState } from "react";
import { useSearchParams, type ShouldRevalidateFunctionArgs } from "react-router";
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

export function useReportFilters(selectedTeamMembers: string[]) {
  const [params, setParams] = useSearchParams();
  const dateRange = useMemo(() => getDateRangeFromSearchParams(params), [params]);
  const selectedUsers = parseCommaSeparatedParam(params.get("users"));
  const teamsParam = params.get("teams");
  const selectedTeams = useMemo(() => parseCommaSeparatedParam(teamsParam), [teamsParam]);
  const [pendingTeams, setPendingTeams] = useState(selectedTeams);

  // Batch team selections because they require fetching members. User changes are local.
  useEffect(() => setPendingTeams(selectedTeams), [selectedTeams]);
  useEffect(() => {
    if (pendingTeams.join(",") === selectedTeams.join(",")) return;
    const timer = setTimeout(() => {
      const next = new URLSearchParams(params);
      next.delete("users");
      if (pendingTeams.length) next.set("teams", pendingTeams.join(","));
      else next.delete("teams");
      setParams(next);
    }, 800);
    return () => clearTimeout(timer);
  }, [params, setParams, pendingTeams, selectedTeams]);

  function setUsers(users: string[]) {
    const next = new URLSearchParams(params);
    next.delete("teams");
    if (users.length) next.set("users", users.join(","));
    else next.delete("users");
    setParams(next);
  }

  function handleDateRangeChange(range: DateRange) {
    if (!range.from || !range.to || isSameDateRange(dateRange, range)) return;
    const next = new URLSearchParams(params);
    next.set("startDate", formatDateForQuery(range.from));
    next.set("endDate", formatDateForQuery(range.to));
    setParams(next);
  }

  // An empty selected team must match no rows, not the entire repository.
  const visibleUsers = selectedUsers.length
    ? selectedUsers
    : selectedTeams.length
      ? selectedTeamMembers
      : null;
  return {
    dateRange,
    handleDateRangeChange,
    selectedUsers,
    pendingTeams,
    visibleLogins: visibleUsers && new Set(visibleUsers),
    toggleUser: (login: string) => setUsers(toggle(selectedUsers, login)),
    toggleTeam: (slug: string) => setPendingTeams((teams) => toggle(teams, slug)),
    clearFilters: () => {
      setPendingTeams([]);
      if (selectedUsers.length || selectedTeams.length) setUsers([]);
    },
  };
}
