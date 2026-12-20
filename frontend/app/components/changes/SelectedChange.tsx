import { lazy, Suspense, useEffect, useRef } from "react";
import { useFetcher, useRevalidator, useSearchParams } from "react-router";
import { Loader2 } from "lucide-react";
import {
  changeNumberSchema,
  changesPageSize,
  type ChangesResponse,
} from "../../../../shared/models/changes";
import type { loader } from "../../routes/app.api.repository.$repoRef.changes.$number";
import type { RepositoryDetails } from "../../routes/types";
import { ChangeDrawer } from "./ChangeDrawer";

// Keep the Markdown renderer and file icons out of the initial table bundle.
const ChangeDetail = lazy(async () => ({ default: (await import("./ChangeDetail")).ChangeDetail }));

const ClassifierInput = lazy(async () => ({
  default: (await import("./ClassifierInput")).ClassifierInput,
}));

const ClassificationPanel = lazy(async () => ({
  default: (await import("./ClassificationPanel")).ClassificationPanel,
}));

function LoadingChange() {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-gray-400">
      <Loader2 className="size-4 animate-spin" />
      Loading pull request…
    </p>
  );
}

function LoadChange({ path }: { path: string }) {
  const { load, data, state } = useFetcher<typeof loader>();
  const { revalidate } = useRevalidator();
  const [params] = useSearchParams();
  const requested = useRef<string | null>(null);
  useEffect(() => {
    if (requested.current === path) return;
    requested.current = path;
    void load(path);
  }, [load, path]);
  if (!data || state !== "idle") return <LoadingChange />;
  if ("error" in data)
    return (
      <div role="alert" className="text-sm text-gray-300">
        {data.error}{" "}
        <button className="text-blue-400" onClick={() => void load(path)}>
          Try again
        </button>
      </div>
    );
  return (
    <Suspense fallback={<LoadingChange />}>
      {data.classification ? (
        <ClassificationPanel
          initial={data.classification}
          path={path}
          onSaved={params.get("table") === "classification" ? () => void revalidate() : undefined}
        />
      ) : data.evidence ? (
        <ClassifierInput evidence={data.evidence} />
      ) : (
        <ChangeDetail detail={data.detail} />
      )}
    </Suspense>
  );
}

type Props = {
  canClassify: boolean;
  result: ChangesResponse;
  page: number;
  repository: RepositoryDetails;
};

export function SelectedChange({ result, page, repository, canClassify }: Props) {
  const [params, setParams] = useSearchParams();
  const requestedView = params.get("view");
  const view =
    canClassify && (requestedView === "evidence" || requestedView === "classification")
      ? requestedView
      : "overview";
  const selection = changeNumberSchema.safeParse(params.get("pr"));
  if (!selection.success) return null;
  const number = selection.data;
  const path = `/app/api/repository/${encodeURIComponent(repository.id)}/changes/${number}${view !== "overview" ? "?view=" + view : ""}`;
  const index = result.rows.findIndex((row) => row.number === number);
  const position = (page - 1) * changesPageSize + index + 1;

  function select(target: number | null, targetPage = page) {
    const next = new URLSearchParams(params);
    if (target === null) {
      next.delete("pr");
      next.delete("view");
    } else next.set("pr", String(target));
    if (targetPage !== page) next.set("page", String(targetPage));
    setParams(next, { replace: true, state: { preserveContentScroll: targetPage === page } });
  }

  function changeView(target: string) {
    const next = new URLSearchParams(params);
    if (target !== "overview") next.set("view", target);
    else next.delete("view");
    setParams(next, { replace: true, state: { preserveContentScroll: true } });
  }

  function step(delta: -1 | 1) {
    if (index === -1) return;
    const row = result.rows[index + delta];
    if (row) return () => select(row.number);
    const adjacent = delta === -1 ? result.previousNumber : result.nextNumber;
    if (adjacent) return () => select(adjacent, page + delta);
  }

  return (
    <ChangeDrawer
      number={number}
      githubUrl={`https://github.com/${repository.org}/${repository.name}/pull/${number}`}
      position={
        index === -1
          ? undefined
          : `${position.toLocaleString("en-US")} of ${result.total.toLocaleString("en-US")}`
      }
      onPrevious={step(-1)}
      onNext={step(1)}
      onClose={() => select(null)}
    >
      {canClassify && (
        <div
          role="group"
          aria-label="Pull request view"
          className="mb-5 flex gap-1 rounded-lg bg-black/20 p-1 text-xs font-medium sm:text-sm"
        >
          {[
            { label: "Overview", value: "overview" },
            { label: "Classifier input", value: "evidence" },
            { label: "Classification", value: "classification" },
          ].map(({ label, value }) => (
            <button
              type="button"
              key={label}
              aria-pressed={view === value}
              onClick={() => changeView(value)}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md py-2 text-gray-400 hover:text-white focus-visible:outline-blue-400 aria-pressed:bg-white/10 aria-pressed:text-white"
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <LoadChange key={path} path={path} />
    </ChangeDrawer>
  );
}
