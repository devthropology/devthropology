import { lazy, Suspense, useEffect, useRef } from "react";
import { useFetcher, useSearchParams } from "react-router";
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

function LoadingChange() {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-gray-400">
      <Loader2 className="size-4 animate-spin" />
      Loading pull request…
    </p>
  );
}

function LoadChange({ repoRef, number }: { repoRef: string; number: number }) {
  const { load, data, state } = useFetcher<typeof loader>();
  const path = `/app/api/repository/${encodeURIComponent(repoRef)}/changes/${number}`;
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
      <ChangeDetail detail={data.detail} />
    </Suspense>
  );
}

type Props = { result: ChangesResponse; page: number; repository: RepositoryDetails };

export function SelectedChange({ result, page, repository }: Props) {
  const [params, setParams] = useSearchParams();
  const selection = changeNumberSchema.safeParse(params.get("pr"));
  if (!selection.success) return null;
  const number = selection.data;
  const index = result.rows.findIndex((row) => row.number === number);
  const position = (page - 1) * changesPageSize + index + 1;

  function select(target: number | null, targetPage = page) {
    const next = new URLSearchParams(params);
    if (target === null) next.delete("pr");
    else next.set("pr", String(target));
    if (targetPage !== page) next.set("page", String(targetPage));
    setParams(next, { replace: true, state: { preserveContentScroll: targetPage === page } });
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
      <LoadChange key={`${repository.id}:${number}`} repoRef={repository.id} number={number} />
    </ChangeDrawer>
  );
}
