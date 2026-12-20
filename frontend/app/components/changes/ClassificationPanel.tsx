import { useState } from "react";
import { Loader2 } from "lucide-react";
import { characteristics, label, purposeBadge } from "./classificationLabels";
import {
  classificationSchema,
  type Classification,
  type ClassificationRun,
} from "../../../../shared/models/prClassification";

const count = (value: number) => value.toLocaleString("en-US");
const usd = (value: number) => "$" + value.toFixed(5);

function RunDetail({ run }: { run: ClassificationRun }) {
  const { result } = run;
  const findings = result.status === "completed" ? result.findings : null;
  const detail = findings && "deliveryStage" in findings ? findings : null;
  const tags = detail ? characteristics(detail) : [];
  return (
    <div className="space-y-4 [overflow-wrap:anywhere]">
      {result.status === "failed" && (
        <p role="alert" className="text-amber-300">
          {result.error}
        </p>
      )}
      {findings && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className={purposeBadge(findings.purpose)}>{label(findings.purpose)}</span>
            <span className="font-medium text-white">{label(findings.runtimeEffect)}</span>
            {tags.map((tag) => (
              <span key={tag} className="rounded-md bg-white/5 px-2 py-1 text-xs text-gray-300">
                {label(tag)}
              </span>
            ))}
          </div>
          <section>
            <h3 className="mb-1 font-semibold text-white">What changed</h3>
            <p className="leading-relaxed">{findings.summary}</p>
            <p className="mt-2 text-gray-400">
              <span className="font-medium text-gray-300">Who’s affected: </span>
              {findings.audience}
            </p>
          </section>
          <details className="text-gray-400">
            <summary className="cursor-pointer text-blue-400 focus-visible:outline-blue-300">
              Why these labels?
            </summary>
            <p className="mt-2 leading-relaxed text-gray-300">{findings.rationale}</p>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
              {[
                ["Purpose", findings.purpose, detail?.confidence.purpose],
                ["Runtime effect", findings.runtimeEffect, detail?.confidence.runtimeEffect],
                ["Maintenance type", findings.maintenanceType],
                ["Delivery stage", detail?.deliveryStage],
                [
                  "Model confidence",
                  typeof findings.confidence === "string" ? findings.confidence : null,
                ],
              ].map(
                ([key, value, confidence]) =>
                  value &&
                  value !== "not_applicable" && (
                    <div key={key}>
                      <dt>{key}</dt>
                      <dd className="mt-1 text-white">
                        {label(value)}
                        {confidence && (
                          <span className="block text-gray-400">
                            {label(confidence)} confidence
                          </span>
                        )}
                      </dd>
                    </div>
                  ),
              )}
            </dl>
          </details>
          {findings.changes.length > 0 && (
            <section className="space-y-2">
              <h3 className="font-semibold text-white">Distinct changes</h3>
              {findings.changes.map((change, index) => (
                <div key={index} className="space-y-2 rounded-lg bg-white/5 p-3">
                  <p className="text-xs font-medium text-blue-300">
                    {label(change.relation)} · {label(change.effect)}
                  </p>
                  <p>{change.summary}</p>
                  {change.files.length > 0 && (
                    <details className="text-xs text-gray-400">
                      <summary className="cursor-pointer text-blue-400 focus-visible:outline-blue-300">
                        {change.files.length} supporting{" "}
                        {change.files.length === 1 ? "file" : "files"}
                      </summary>
                      {[...new Set(change.files)].map((file) => (
                        <p className="mt-2 font-mono" key={file}>
                          {file}
                        </p>
                      ))}
                    </details>
                  )}
                </div>
              ))}
            </section>
          )}
          {detail && (
            <dl className="space-y-3 border-y border-white/10 py-3">
              {[
                ["Implementation complexity", detail.complexity, detail.complexityReason],
                ["Test changes", detail.testChanges, detail.testReason],
              ].map(([key, value, reason]) => (
                <div key={key}>
                  <dt className="font-medium text-white">
                    {key} · {label(value)}
                  </dt>
                  <dd className="mt-1 text-gray-400">{reason}</dd>
                </div>
              ))}
            </dl>
          )}
          {findings.limitations.length > 0 && (
            <section>
              <h4 className="mb-1 font-semibold text-amber-300">Limitations</h4>
              <ul className="list-disc space-y-1 pl-4">
                {findings.limitations.map((note, index) => (
                  <li key={index}>{note}</li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function RunUsage({ run }: { run: ClassificationRun }) {
  const { usage } = run;
  return (
    <section className="space-y-2 text-xs text-gray-400">
      <p>
        {run.model} · {run.effort} reasoning · {run.version} · {(run.durationMs / 1000).toFixed(1)}s
      </p>
      {usage ? (
        <>
          <dl className="flex flex-wrap gap-x-5 gap-y-2 tabular-nums">
            <div>
              <dt>Input tokens</dt>
              <dd className="text-sm text-white">{count(usage.input)}</dd>
            </div>
            <div>
              <dt>Output tokens</dt>
              <dd className="text-sm text-white">{count(usage.output)}</dd>
            </div>
            <div>
              <dt>Estimated cost</dt>
              <dd className="text-sm text-white">{usd(usage.estimatedUsd)}</dd>
            </div>
          </dl>
          <p>
            Input includes {count(usage.cached)} cached and {count(usage.cacheWrite)} cache write
            tokens.
            {usage.reasoning !== null &&
              ` Output includes ${count(usage.reasoning)} reasoning tokens.`}
          </p>
        </>
      ) : (
        <p>Usage unavailable. This does not mean the run was free.</p>
      )}
    </section>
  );
}

export function ClassificationPanel({
  initial,
  path,
  onSaved,
}: {
  initial: Classification;
  path: string;
  onSaved?: () => void;
}) {
  const [plan, setPlan] = useState(initial);
  const [index, setIndex] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const selected = plan.history[index];
  const total = plan.history.reduce((sum, run) => sum + (run.usage?.estimatedUsd ?? 0), 0);
  const known = plan.history.filter((run) => run.usage).length;

  async function run() {
    setPending(true);
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "send-to-openai", revision: plan.revision }),
        redirect: "error",
      });
      if (response.status === 409) {
        setError("The input or run history changed. Reopen this view before sending.");
        return;
      }
      if (!response.ok) throw new Error();
      setPlan(classificationSchema.parse(await response.json()));
      setIndex(0);
      onSaved?.();
    } catch {
      setError(
        "Couldn’t confirm the result. Check run history before trying again; the request may have been billed.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <article className="space-y-5 text-sm text-gray-300">
      <h2 className="text-xl font-semibold tracking-tight text-white [overflow-wrap:anywhere]">
        {plan.title}
      </h2>
      {plan.incomplete && (
        <p className="text-amber-300">
          Evidence is incomplete. Review the Classifier input tab for omissions.
        </p>
      )}
      {plan.historyWarning === "unreadable" && (
        <p className="text-amber-300">
          Some attempts were interrupted or use an older format. Their costs aren’t included.
        </p>
      )}

      {selected && (
        <>
          {plan.history.length > 1 && (
            <select
              aria-label="Classification run"
              value={index}
              onChange={(event) => setIndex(Number(event.target.value))}
              className="max-w-full rounded-md border border-white/10 bg-gray-900 px-2 py-1.5 text-xs text-gray-300"
            >
              {plan.history.map((run, i) => (
                <option value={i} key={run.startedAt}>
                  {i === 0 ? "Latest" : "Earlier"} · {run.version.split("-")[0]} ·{" "}
                  {new Date(run.startedAt).toLocaleString()} ·{" "}
                  {run.result.status === "failed" ? "Failed" : label(run.result.findings.purpose)}
                </option>
              ))}
            </select>
          )}
          {selected.previousInput && (
            <p className="text-sm text-amber-300">
              This run used different evidence. The PR or its stored patches have changed.
            </p>
          )}
          <RunDetail key={selected.startedAt} run={selected} />
        </>
      )}
      <details
        className="space-y-3 rounded-lg bg-white/5 p-4"
        open={!selected || selected.result.status === "failed"}
      >
        <summary className="cursor-pointer font-medium text-white focus-visible:outline-blue-300">
          {selected ? "Model, cost and rerun" : "Classify this PR"}
        </summary>
        {selected && <RunUsage run={selected} />}
        {known > 0 && plan.history.length > 1 && (
          <p className="text-xs text-gray-400">
            Estimated total: {usd(total)} · Usage reported for {known} of {plan.history.length}{" "}
            runs.
          </p>
        )}

        <div className="space-y-1 text-xs text-gray-400">
          <p>
            {selected ? "Next run" : "OpenAI"} · {plan.model} · {label(plan.effort)} reasoning ·{" "}
            {plan.version}
          </p>
          <p>
            {plan.included} of {plan.files} files with patches · {count(plan.patchBytes)} bytes
          </p>
        </div>
        {plan.historyWarning === "pending" ? (
          <p role="status">A run may still be in progress. Reopen this tab in a moment to check.</p>
        ) : !plan.included ? (
          <p>No patches to classify. Check the repository’s backfill status.</p>
        ) : !plan.configured ? (
          <p>Set OPENAI_API_KEY on the backend and restart it to enable classification.</p>
        ) : error ? (
          <p role="alert" className="text-amber-300">
            {error}
          </p>
        ) : pending ? (
          <p role="status" className="flex items-center gap-2">
            <Loader2 className="size-4 animate-spin" />
            Classifying with Sol…
          </p>
        ) : (
          <>
            <p id="classification-notice" className="text-xs leading-relaxed text-gray-400">
              Each click sends the PR title, description, branches, file metadata and included
              patches to OpenAI in one paid request.
            </p>
            <button
              type="button"
              aria-describedby="classification-notice"
              className="rounded-md bg-blue-600 px-3 py-2 font-medium text-white hover:bg-blue-500 focus-visible:outline-blue-300"
              onClick={() => void run()}
            >
              {selected ? "Classify again" : "Classify PR"}
            </button>
          </>
        )}
      </details>
    </article>
  );
}
