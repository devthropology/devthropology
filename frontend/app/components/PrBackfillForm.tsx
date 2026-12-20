import { useEffect, useState } from "react";
import {
  prBackfillOptions,
  prBackfillPreview,
  type PrBackfillOptions,
} from "../../../shared/models/prBackfill";
import { apiBase, authenticatedFetch } from "../config";
import { ReportUserFilter } from "./reports/ReportUserFilter";

type Preview = ReturnType<typeof prBackfillPreview.parse>;
const field =
  "mt-1 block w-full min-w-0 rounded-md border border-gray-600 bg-gray-700 px-3 py-2 text-white focus:ring-2 focus:ring-blue-500";

export function PrBackfillForm({
  repositoryId,
  userToken,
  syncing,
  onStart,
}: {
  repositoryId: string;
  userToken: string;
  syncing: boolean;
  onStart: (options: PrBackfillOptions) => void;
}) {
  const [author, setAuthor] = useState("");
  const [since, setSince] = useState("");
  const [count, setCount] = useState("100");
  const [preview, setPreview] = useState<Preview | "loading" | "error">("loading");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (syncing) return;
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      setPreview("loading");
      const url = new URL(`${apiBase()}/api/repository/${repositoryId}/sync/pr-backfill/preview`);
      if (since) url.searchParams.set("since", since);
      const response = await authenticatedFetch(url.toString(), userToken, {
        signal,
        retryCount: 0,
      });
      if (!response.ok) throw new Error("Preview unavailable");
      const data = prBackfillPreview.parse(await response.json());
      if (!signal.aborted) setPreview(data);
    };
    void load().catch(() => {
      if (!signal.aborted) setPreview("error");
    });
    return () => controller.abort();
  }, [repositoryId, userToken, since, syncing, retry]);

  const options = prBackfillOptions.safeParse({
    author: author || undefined,
    since: since || undefined,
    count,
  });
  const rows = Array.isArray(preview) ? preview : [];
  const matched = author ? rows.filter((row) => row.author === author) : rows;
  const total = matched.reduce((sum, row) => sum + row.total, 0);
  const remaining = matched.reduce((sum, row) => sum + row.remaining, 0);
  const batch = options.success ? Math.min(remaining, options.data.count) : 0;

  return (
    <fieldset disabled={syncing} className="min-w-0 space-y-4 text-sm text-gray-400">
      <div>
        <p className="mb-1 font-medium">PR author</p>
        <ReportUserFilter
          label="authors"
          singleSelect
          users={rows.map((row) => row.author)}
          selectedUsers={author ? [author] : []}
          onToggle={setAuthor}
          onClear={() => setAuthor("")}
          disabled={syncing || !Array.isArray(preview)}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="min-w-0 font-medium">
          Created since (UTC)
          <input
            className={field}
            type="date"
            value={since}
            onChange={(e) => {
              setPreview("loading");
              setSince(e.target.value);
            }}
          />
          <span className="text-xs font-normal">Leave blank for all dates.</span>
        </label>
        <label className="min-w-0 font-medium">
          PR count limit
          <input
            className={field}
            inputMode="numeric"
            value={count}
            onChange={(e) => setCount(e.target.value)}
          />
          <span className={options.success ? "text-xs font-normal" : "text-xs text-red-400"}>
            Enter 1–5,000 PRs.
          </span>
        </label>
      </div>
      <div aria-live="polite" className="rounded-md bg-gray-900 p-4">
        {preview === "loading" ? (
          "Loading preview…"
        ) : preview === "error" ? (
          <p>
            Could not load preview.{" "}
            <button
              type="button"
              className="text-blue-400 underline"
              onClick={() => setRetry((n) => n + 1)}
            >
              Retry
            </button>
          </p>
        ) : (
          <>
            <dl className="space-y-1">
              {Object.entries({
                "Matching closed PRs": total,
                "Already collected": total - remaining,
                Remaining: remaining,
                "This run": batch,
              }).map(([label, value]) => (
                <div key={label} className="flex justify-between gap-2">
                  <dt>{label}</dt>
                  <dd className="text-white tabular-nums">{value.toLocaleString()}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-xs">
              {!total
                ? "No closed PRs match these filters."
                : !remaining
                  ? "Nothing left to backfill."
                  : batch > 0
                    ? `Estimated GitHub requests: ${(batch * 3).toLocaleString()} (more for paginated results).`
                    : null}
            </p>
          </>
        )}
      </div>
      <button
        type="button"
        disabled={!batch || syncing}
        onClick={() => {
          if (batch && options.success) onStart(options.data);
        }}
        className="w-full rounded-md bg-blue-600 px-4 py-2 text-base font-medium text-white hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:bg-gray-600"
      >
        {syncing ? "Syncing..." : "Start Sync"}
      </button>
    </fieldset>
  );
}
