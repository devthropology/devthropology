import { useState } from "react";
import { ChevronDown, ShieldCheck } from "lucide-react";
import type { EvidencePreview } from "../../../../shared/models/prEvidence";

type File = EvidencePreview["changedFiles"][number];
const count = (n: number) => n.toLocaleString("en-US");
const omitted = {
  missing: "No stored patch",
  no_changes: "No line changes",
  generated: "Generated file",
  budget: "Over size limit",
};

function Diff({ patch }: { patch: string }) {
  return (
    <pre
      tabIndex={0}
      aria-label="Patch"
      className="max-h-80 overflow-auto overscroll-contain bg-gray-950 py-2 font-mono text-xs leading-5 text-gray-300 focus-visible:outline-blue-400"
      onKeyDown={(event) => {
        // Let the arrow keys scroll the focused patch instead of changing PRs.
        if (event.key === "ArrowDown" || event.key === "ArrowUp") event.stopPropagation();
      }}
    >
      <code className="block w-max min-w-full">
        {patch.split("\n").map((line, i) => (
          <span
            key={i}
            className={`block min-h-5 px-3 ${
              line.startsWith("+")
                ? "bg-emerald-400/10 text-emerald-300"
                : line.startsWith("-")
                  ? "bg-rose-400/10 text-rose-300"
                  : line.startsWith("@@")
                    ? "bg-blue-400/10 text-blue-300"
                    : ""
            }`}
          >
            {line}
          </span>
        ))}
      </code>
    </pre>
  );
}

function FileRow({ file }: { file: File }) {
  const [open, setOpen] = useState(false);
  const info = (
    <div className="min-w-0 flex-1 space-y-1 text-xs">
      <div className="font-mono text-gray-100 [overflow-wrap:anywhere]">{file.path}</div>
      {file.previousPath && <p className="break-all">From {file.previousPath}</p>}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-gray-400">
        <span className="capitalize">{file.category}</span> · {file.status}
        <span className="text-emerald-400">+{count(file.additions)}</span>
        <span className="text-rose-400">−{count(file.deletions)}</span>
        {file.selection !== "included" && (
          <span className="ml-auto text-amber-300">{omitted[file.selection]}</span>
        )}
      </div>
    </div>
  );
  if (file.selection !== "included") return <div className="p-3">{info}</div>;
  return (
    <details className="group" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex cursor-pointer list-none items-center gap-2 p-3 hover:bg-white/5 focus-visible:outline-blue-400">
        {info}
        <ChevronDown className="size-4 shrink-0 text-gray-400 group-open:rotate-180" />
      </summary>
      {open && <Diff patch={file.patch} />}
    </details>
  );
}

export function ClassifierInput({ evidence }: { evidence: EvidencePreview }) {
  const { changedFiles, patchStatus, fileStatus, patchBytes, patchLimit } = evidence;
  const included = changedFiles.filter((f) => f.selection === "included").length;
  const missing = changedFiles.filter((f) => f.selection === "missing").length;
  const limited = changedFiles.filter((f) => f.selection === "budget").length;
  const incomplete = fileStatus !== "complete" || changedFiles.length !== evidence.files;
  return (
    <article className="space-y-5 text-sm text-gray-300">
      <header className="space-y-2">
        <h2 className="text-xl font-semibold tracking-tight text-white [overflow-wrap:anywhere]">
          {evidence.title}
        </h2>
        <p className="flex items-center gap-1.5 text-xs text-gray-400">
          <ShieldCheck className="size-4 shrink-0 text-blue-400" />
          Preview only. No data is sent to a model.
        </p>
      </header>

      <section aria-label="Patch coverage" className="space-y-3 rounded-lg bg-white/5 p-4">
        <dl className="flex flex-wrap justify-between gap-3">
          <div>
            <dt className="text-xs text-gray-400">Patches included</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums text-white">
              {count(included)}{" "}
              <span className="text-sm font-normal text-gray-400">
                of {count(evidence.files)} files
              </span>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-gray-400">Patch budget</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums text-white">
              {count(patchBytes)}{" "}
              <span className="text-sm font-normal text-gray-400">/ {count(patchLimit)} bytes</span>
            </dd>
          </div>
        </dl>
        <div className="h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
          <div
            className="h-full rounded-full bg-blue-400"
            style={{ width: `${(patchBytes / patchLimit) * 100}%` }}
          />
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-400">
          <span className={incomplete ? "text-amber-300" : ""}>
            File list: {fileStatus ?? "untracked"}
          </span>
          <span className={patchStatus !== "complete" ? "text-amber-300" : ""}>
            Patch collection: {patchStatus ?? "untracked"}
          </span>
        </div>
        {incomplete && (
          <p className="text-xs text-amber-300">
            {changedFiles.length} of {evidence.files} files stored. File coverage is not verified.
          </p>
        )}
        {missing > 0 && (
          <p className="text-xs text-amber-300">
            {missing} {missing === 1 ? "file has" : "files have"} changed lines but no stored patch.
          </p>
        )}
        {limited > 0 && (
          <p className="text-xs text-amber-300">
            {limited} {limited === 1 ? "patch omitted" : "patches omitted"} to stay within the size
            limit.
          </p>
        )}
      </section>

      <details className="group rounded-lg bg-white/5">
        <summary className="flex cursor-pointer list-none items-center justify-between p-3 font-medium text-white hover:bg-white/5 focus-visible:outline-blue-400">
          Description &amp; branches
          <ChevronDown className="size-4 text-gray-400 group-open:rotate-180" />
        </summary>
        <div className="space-y-3 px-3 pb-3 text-xs [overflow-wrap:anywhere]">
          <p className="font-mono text-gray-400">
            {evidence.sourceBranch} → {evidence.targetBranch}
          </p>
          <p className="whitespace-pre-wrap leading-relaxed">
            {evidence.description?.trim() ? evidence.description : "No description provided."}
          </p>
          {evidence.descriptionTruncated && (
            <p className="text-amber-300">Description truncated.</p>
          )}
        </div>
      </details>

      <section className="space-y-2">
        <h3 className="font-semibold text-white">Files &amp; patches</h3>
        <p className="text-xs text-gray-400">
          {included > 0 && "Expand a file to inspect its patch. "}
          {included < changedFiles.length &&
            "Files without patches still contribute their metadata."}
        </p>
        {!changedFiles.length ? (
          <p>No file details available.</p>
        ) : (
          <div className="divide-y divide-white/10 overflow-hidden rounded-lg bg-white/5">
            {changedFiles.map((file) => (
              <FileRow key={file.path} file={file} />
            ))}
          </div>
        )}
      </section>
    </article>
  );
}
