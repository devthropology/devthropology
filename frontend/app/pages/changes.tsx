import { useMemo } from "react";
import { Link, useNavigation, useSearchParams } from "react-router";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Search,
  X,
} from "lucide-react";
import {
  changesPageSize,
  changesTimeZone,
  type ChangesQuery,
  type ChangesResponse,
} from "../../../shared/models/changes";
import {
  classificationSummarySchema,
  classifierVersion,
} from "../../../shared/models/prClassification";
import { label } from "../components/changes/classificationLabels";
import { ClassificationCells } from "../components/changes/ClassificationCells";
import { SelectedChange } from "../components/changes/SelectedChange";
import { ReportUserFilter } from "../components/reports/ReportUserFilter";
import { EnhancedDateRangePicker } from "../components/ui/EnhancedDateRangePicker";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../components/ui/table";
import { Button } from "../components/ui/button";
import { formatDateForQuery, parseDateParam } from "../utils/dateRange";
import { parseCommaSeparatedParam } from "../utils/reportTeamFilters";
import { buildContributorPath } from "../utils/repositoryRoutes";
import type { RepositoryDetails } from "../routes/types";

const dateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: changesTimeZone,
  month: "short",
  day: "numeric",
  year: "numeric",
});
const count = (n: number) => n.toLocaleString("en-US");
function nextDirection(query: ChangesQuery, key: ChangesQuery["sort"]) {
  if (query.sort === key) return query.direction === "desc" ? "asc" : "desc";
  return key === "title" || key === "author" ? "asc" : "desc";
}

const columns: { key: ChangesQuery["sort"]; label: string; className: string }[] = [
  { key: "title", label: "Pull request", className: "w-full" },
  { key: "author", label: "Author", className: "hidden md:table-cell" },
  { key: "lines", label: "Lines", className: "text-right" },
  { key: "files", label: "Files", className: "hidden text-right lg:table-cell" },
  { key: "rounds", label: "Review rounds", className: "hidden text-right lg:table-cell" },
  { key: "merged", label: "Merged", className: "hidden text-right sm:table-cell" },
];

type Props = {
  canClassify: boolean;
  query: ChangesQuery;
  result: ChangesResponse;
  repository: RepositoryDetails;
};

export function ChangesPage({ query, result, repository, canClassify }: Props) {
  const [params, setParams] = useSearchParams();
  const classification = canClassify && query.table === "classification";
  const navigation = useNavigation();
  const pending = navigation.location;
  // Toggle against the pending URL so rapid multi-select clicks accumulate.
  const filters = pending ? new URLSearchParams(pending.search) : params;
  const users = parseCommaSeparatedParam(filters.get("users"));
  const teams = parseCommaSeparatedParam(filters.get("teams"));
  const teamNames = new Map(result.teams.map((t) => [t.slug, t.name]));
  const teamName = (slug: string) => teamNames.get(slug) ?? slug;
  const { startDate, endDate, page, sort, direction } = query;
  const range = useMemo(
    () => ({ from: parseDateParam(startDate), to: parseDateParam(endDate) }),
    [startDate, endDate],
  );
  const coverage = result.coverage;
  const first = (page - 1) * changesPageSize;
  const last = first + result.rows.length;

  function openChange(number: number) {
    const next = new URLSearchParams(params);
    next.set("pr", String(number));
    if (classification) next.set("view", "classification");
    setParams(next, { state: { preserveContentScroll: true } });
  }

  function update(changes: Record<string, string>) {
    const next = new URLSearchParams(filters);
    next.delete("page");
    next.delete("pr");
    next.delete("view");
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next);
  }

  function toggle(key: "users" | "teams", value: string) {
    const selected = key === "users" ? users : teams;
    const next = selected.includes(value)
      ? selected.filter((v) => v !== value)
      : [...selected, value];
    update({ teams: "", users: "", [key]: next.join(",") });
  }

  const clearSelection = () => update({ users: "", teams: "" });
  const selected = teams.length ? teams : users;

  return (
    <div className="min-w-0 space-y-4 pb-6">
      <SelectedChange
        canClassify={canClassify}
        repository={repository}
        result={result}
        page={page}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-white">Changes</h1>
          <span className="text-sm text-gray-400" aria-live="polite">
            {count(result.total)} {query.purpose || query.effect ? "matching" : "merged"}{" "}
            {result.total === 1 ? "PR" : "PRs"}
          </span>
          {pending && (
            <Loader2 className="h-4 w-4 animate-spin text-blue-400" aria-label="Loading changes" />
          )}
        </div>
        <EnhancedDateRangePicker
          className="w-full sm:w-[280px]"
          value={range}
          onChange={({ from, to }) => {
            if (from && to)
              update({ startDate: formatDateForQuery(from), endDate: formatDateForQuery(to) });
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <form
          role="search"
          className="flex h-10 min-w-0 flex-[1_1_260px] items-center rounded-md border border-white/20 bg-[#0f172a] focus-within:border-blue-400"
          onSubmit={(event) => {
            event.preventDefault();
            update({ q: String(new FormData(event.currentTarget).get("q") ?? "").trim() });
          }}
        >
          <input
            key={query.q}
            type="search"
            name="q"
            aria-label="Search by title or PR number"
            placeholder="Search by title or PR number"
            maxLength={256}
            defaultValue={query.q}
            className="min-w-0 flex-1 bg-transparent px-3 text-sm text-white outline-none placeholder:text-gray-400"
          />
          <button
            type="submit"
            aria-label="Search pull requests"
            className="p-3 text-gray-400 hover:text-white"
          >
            <Search className="h-4 w-4" />
          </button>
        </form>
        <ReportUserFilter
          label="authors"
          users={result.authors}
          selectedUsers={users}
          onToggle={(value) => toggle("users", value)}
          onClear={clearSelection}
        />
        <ReportUserFilter
          label="teams"
          users={[...teamNames.keys()]}
          optionLabel={teamName}
          selectedUsers={teams}
          onToggle={(value) => toggle("teams", value)}
          onClear={clearSelection}
          disabled={!result.teams.length}
        />
      </div>
      {(selected.length > 0 || query.q) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {query.q && (
            <button
              className="flex min-w-0 items-center gap-1 rounded-full bg-white/10 px-3 py-1 text-gray-200 hover:bg-white/20"
              aria-label="Remove search"
              onClick={() => update({ q: "" })}
            >
              <span className="truncate">Search: {query.q}</span>
              <X className="h-3 w-3 shrink-0" />
            </button>
          )}
          {selected.map((value) => (
            <button
              key={value}
              className="flex min-w-0 items-center gap-1 rounded-full bg-white/10 px-3 py-1 text-gray-200 hover:bg-white/20 [overflow-wrap:anywhere]"
              aria-label={`Remove ${teams.length ? teamName(value) : value}`}
              onClick={() => toggle(teams.length ? "teams" : "users", value)}
            >
              {teams.length ? teamName(value) : value}
              <X className="h-3 w-3" />
            </button>
          ))}
          {selected.length + Number(!!query.q) > 1 && (
            <button
              className="text-blue-400 hover:underline"
              onClick={() => update({ users: "", teams: "", q: "", purpose: "", effect: "" })}
            >
              Clear filters
            </button>
          )}
        </div>
      )}
      {canClassify && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div
            role="group"
            aria-label="Changes table"
            className="flex gap-1 rounded-lg bg-black/20 p-1 text-sm font-medium"
          >
            {["Overview", "Classification"].map((name) => (
              <button
                key={name}
                aria-pressed={classification === (name === "Classification")}
                onClick={() => {
                  const next = new URLSearchParams(params);
                  if (name === "Classification") next.set("table", "classification");
                  else {
                    next.delete("table");
                    next.delete("purpose");
                    next.delete("effect");
                    if (query.purpose || query.effect) next.delete("page");
                  }
                  setParams(next);
                }}
                className="rounded-md px-3 py-1.5 text-gray-400 hover:text-white focus-visible:outline-blue-400 aria-pressed:bg-white/10 aria-pressed:text-white"
              >
                {name}
              </button>
            ))}
          </div>
          {classification && coverage && (
            <div
              className="flex items-center gap-2 text-xs tabular-nums text-gray-400"
              aria-live="polite"
              title="Coverage before filtering by classification"
            >
              <span className="h-1.5 w-20 overflow-hidden rounded-full bg-white/10">
                <span
                  className="block h-full bg-blue-400"
                  style={{
                    width: `${coverage.total ? (100 * coverage.classified) / coverage.total : 0}%`,
                  }}
                />
              </span>
              {count(coverage.classified)} of {count(coverage.total)} classified ·{" "}
              {classifierVersion}
            </div>
          )}
          {classification && (
            <details className="text-xs text-gray-400 open:basis-full">
              <summary className="cursor-pointer text-blue-400 hover:underline focus-visible:outline-blue-300">
                How to read these labels
              </summary>
              <p className="mt-2 max-w-3xl leading-relaxed">
                <strong className="text-gray-200">Purpose</strong> is why the PR was written.{" "}
                <strong className="text-gray-200">Runtime effect</strong> is what the code changes,
                not whether it has shipped. “Internal” means operations change without changing what
                callers get. “Mixed” flags a separate behavior change alongside the main work.
                Complexity describes the implementation, not effort. Test changes cover this PR
                only.
              </p>
            </details>
          )}
        </div>
      )}
      {/* Several columns move into the row summary on small screens. Keep their sort controls available. */}
      <div
        className={`flex flex-wrap items-center gap-2 text-sm text-gray-400 ${classification ? "" : "lg:hidden"}`}
      >
        {classification && (
          <>
            <select
              aria-label="Classification status or purpose"
              className="rounded border border-white/20 bg-gray-900 px-2 py-1 text-white"
              value={query.purpose ?? ""}
              onChange={({ target: { value } }) =>
                update(
                  value === "unclassified" ? { purpose: value, effect: "" } : { purpose: value },
                )
              }
            >
              <option value="">All PRs</option>
              <option value="classified">Classified only</option>
              <option value="unclassified">Not classified</option>
              <optgroup label="Purpose">
                {classificationSummarySchema.shape.purpose.options.map((value) => (
                  <option key={value} value={value}>
                    {label(value)}
                  </option>
                ))}
              </optgroup>
            </select>
            <select
              aria-label="Runtime effect"
              className="rounded border border-white/20 bg-gray-900 px-2 py-1 text-white disabled:text-gray-500"
              disabled={query.purpose === "unclassified"}
              value={query.effect ?? ""}
              onChange={({ target: { value } }) => update({ effect: value })}
            >
              <option value="">All runtime effects</option>
              {classificationSummarySchema.shape.runtimeEffect.options.map((value) => (
                <option key={value} value={value}>
                  {label(value)}
                </option>
              ))}
            </select>
            {(query.purpose || query.effect) && (
              <button
                className="text-blue-400 hover:underline"
                onClick={() => update({ purpose: "", effect: "" })}
              >
                Clear classification filters
              </button>
            )}
          </>
        )}
        <label className={classification ? "sm:ml-auto" : ""} htmlFor="change-sort">
          Sort by
        </label>
        <select
          id="change-sort"
          className="rounded border border-white/20 bg-gray-900 px-2 py-1 text-white"
          value={sort}
          onChange={(event) => update({ sort: event.target.value })}
        >
          {columns.map(({ key, label }) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <button
          className="flex items-center gap-1 rounded px-2 py-1 text-blue-400"
          onClick={() => update({ direction: nextDirection(query, sort) })}
        >
          {direction === "asc" ? (
            <>
              <ArrowUp className="size-4" />
              Ascending
            </>
          ) : (
            <>
              <ArrowDown className="size-4" />
              Descending
            </>
          )}
        </button>
      </div>
      <div
        className="overflow-hidden rounded-lg border border-white/10 bg-white/5"
        aria-busy={!!pending}
      >
        <Table>
          <caption className="sr-only">
            Merged pull requests by merge date (Eastern time). Lines sort by additions plus
            deletions.
          </caption>
          <TableHeader>
            <TableRow className="border-white/10 hover:bg-transparent">
              {classification ? (
                <>
                  <TableHead scope="col" className="w-3/5 px-3 text-gray-400 lg:w-[42%]">
                    Pull request
                  </TableHead>
                  <TableHead scope="col" className="px-3 text-gray-400">
                    <span className="lg:hidden">Classification</span>
                    <span className="hidden lg:inline">Purpose</span>
                  </TableHead>
                  {["Runtime effect", "Complexity", "Test changes"].map((name) => (
                    <TableHead
                      key={name}
                      scope="col"
                      className="hidden px-3 text-gray-400 lg:table-cell"
                    >
                      {name}
                    </TableHead>
                  ))}
                </>
              ) : (
                columns.map(({ key, label, className }) => {
                  const active = sort === key;
                  const Icon = active ? (direction === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
                  return (
                    <TableHead
                      key={key}
                      scope="col"
                      aria-sort={
                        active ? (direction === "asc" ? "ascending" : "descending") : undefined
                      }
                      className={`whitespace-nowrap px-3 text-gray-400 ${className}`}
                    >
                      <button
                        className={`inline-flex items-center gap-1 hover:text-white ${active ? "text-blue-400" : ""}`}
                        onClick={() => update({ sort: key, direction: nextDirection(query, key) })}
                      >
                        {label}
                        <Icon className="h-3.5 w-3.5" />
                      </button>
                    </TableHead>
                  );
                })
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.rows.map((row) => {
              const author = (
                <Link
                  className="break-all text-blue-400 hover:underline"
                  to={buildContributorPath(row.author, repository.id)}
                >
                  {row.author}
                </Link>
              );
              const merged = dateFormat.format(new Date(row.merged));
              return (
                <TableRow
                  key={row.number}
                  className="cursor-pointer border-white/10 text-gray-300 hover:bg-white/5"
                  onClick={(event) => {
                    if (
                      (event.target as Element).closest("a,button") ||
                      window.getSelection()?.toString()
                    )
                      return;
                    openChange(row.number);
                  }}
                >
                  <TableCell className="px-3 py-3">
                    <div className="flex flex-wrap items-baseline sm:flex-nowrap">
                      <a
                        className="mr-2 shrink-0 text-gray-400 hover:text-blue-300 hover:underline"
                        aria-label={`Open #${row.number} on GitHub`}
                        href={`https://github.com/${repository.org}/${repository.name}/pull/${row.number}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        #{row.number}
                      </a>
                      <button
                        type="button"
                        id={`change-${row.number}`}
                        aria-haspopup="dialog"
                        className="text-left text-white hover:text-blue-300 focus-visible:outline-blue-400 [overflow-wrap:anywhere]"
                        onClick={() => openChange(row.number)}
                      >
                        {row.title}
                      </button>
                    </div>
                    {classification ? (
                      <div className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs text-gray-400">
                        {author}
                        <time dateTime={row.merged}>{merged}</time>
                        <span className="tabular-nums">
                          +{count(row.additions)} −{count(row.deletions)}
                        </span>
                      </div>
                    ) : (
                      <div className="mt-1 flex flex-wrap gap-2 text-xs text-gray-400 lg:hidden">
                        <span className="md:hidden">{author}</span>
                        <span className="sm:hidden">{merged}</span>
                        <span>
                          {count(row.files)} {row.files === 1 ? "file" : "files"}
                        </span>
                        <span>
                          {row.rounds ?? "—"} review {row.rounds === 1 ? "round" : "rounds"}
                        </span>
                      </div>
                    )}
                  </TableCell>
                  {classification ? (
                    <ClassificationCells summary={row.classification} />
                  ) : (
                    <>
                      <TableCell className="hidden min-w-36 px-3 md:table-cell">{author}</TableCell>
                      <TableCell className="whitespace-nowrap px-3 text-right tabular-nums">
                        <span className="text-emerald-400">+{count(row.additions)}</span>{" "}
                        <span className="text-rose-400">−{count(row.deletions)}</span>
                      </TableCell>
                      <TableCell className="hidden px-3 text-right tabular-nums lg:table-cell">
                        {count(row.files)}
                      </TableCell>
                      <TableCell className="hidden px-3 text-right tabular-nums lg:table-cell">
                        {row.rounds ?? "—"}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap px-3 text-right text-gray-400 sm:table-cell">
                        <time dateTime={row.merged}>{merged}</time>
                      </TableCell>
                    </>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {!result.rows.length && (
          <div className="space-y-2 px-4 py-12 text-center text-sm text-gray-400">
            <p>
              {result.total
                ? "This page is out of range."
                : "No merged pull requests match these filters."}
            </p>
            {page > 1 ? (
              <button className="text-blue-400" onClick={() => update({})}>
                Go to first page
              </button>
            ) : (
              <Link to={classification ? "?table=classification" : "."} className="text-blue-400">
                Reset filters
              </Link>
            )}
          </div>
        )}
      </div>
      {result.total > changesPageSize && !!result.rows.length && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-400">
          <span>
            {count(first + 1)}–{count(last)} of {count(result.total)}
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              className="border-white/20 bg-transparent text-gray-200 hover:bg-white/10 hover:text-white"
              disabled={page === 1}
              onClick={() => update({ page: String(page - 1) })}
            >
              <ChevronLeft />
              Previous
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="border-white/20 bg-transparent text-gray-200 hover:bg-white/10 hover:text-white"
              disabled={last >= result.total}
              onClick={() => update({ page: String(page + 1) })}
            >
              Next
              <ChevronRight />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
