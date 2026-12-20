import { useState } from "react";
import Markdown from "markdown-to-jsx/react";
import { ArrowRight, ChevronDown, GitBranch } from "lucide-react";
import {
  changesTimeZone,
  fileCategories,
  type ChangeDetail as Detail,
  type FileCategory,
} from "../../../../shared/models/changes";
import { formatCompactTime } from "../../utils/time";
import { PierreFileIcon } from "../PierreFileIcon";

const date = new Intl.DateTimeFormat("en-US", {
  timeZone: changesTimeZone,
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});
const count = (value: number) => value.toLocaleString("en-US");

function elapsed(created: string, end: string | null) {
  if (!end) return "—";
  const hours = (Date.parse(end) - Date.parse(created)) / 3600000;
  return hours < 0 ? "—" : formatCompactTime(hours);
}

const categoryStyle: Record<FileCategory, { label: string; color: string }> = {
  production: { label: "Production", color: "bg-blue-400" },
  test: { label: "Tests", color: "bg-emerald-400" },
  build: { label: "Build & config", color: "bg-amber-400" },
  docs: { label: "Docs", color: "bg-violet-400" },
  generated: { label: "Generated", color: "bg-slate-400" },
};

function FileGroup({
  files,
  category,
  lines,
  total,
}: {
  files: Detail["changedFiles"];
  category: FileCategory;
  lines: number;
  total: number;
}) {
  const [open, setOpen] = useState(false);
  const { label, color } = categoryStyle[category];
  return (
    <div className="border-t border-white/10 first:border-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 px-3 py-3 text-left hover:bg-white/5 focus-visible:outline-offset-[-2px]"
      >
        <span className={`size-2 shrink-0 rounded-full ${color}`} />
        <span className="flex-1 font-medium text-gray-100">
          {label} <span className="ml-1 text-xs text-gray-400">{count(files.length)}</span>
        </span>
        <span className="text-xs tabular-nums text-gray-300">
          {count(lines)} {lines === 1 ? "line" : "lines"}
        </span>
        {total > 0 && (
          <span className="w-10 text-right text-xs tabular-nums text-gray-400">
            {Math.round((lines * 100) / total)}%
          </span>
        )}
        <ChevronDown className={`size-4 shrink-0 text-gray-400 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ul className="space-y-3 bg-black/10 px-3 py-3">
          {files.map((file) => (
            <li key={file.path} className="flex items-start gap-2 text-xs">
              <PierreFileIcon path={file.path} />
              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="font-mono text-gray-200">{file.path}</span>
                {file.status !== "modified" && (
                  <p className="text-gray-400">
                    {file.status}
                    {file.previousPath && ` from ${file.previousPath}`}
                  </p>
                )}
              </div>
              <span className="shrink-0 tabular-nums">
                <span className="text-emerald-400">+{count(file.additions)}</span>{" "}
                <span className="text-rose-400">−{count(file.deletions)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FileComposition({ detail }: { detail: Detail }) {
  const groups = fileCategories
    .map((category) => {
      const files = detail.changedFiles.filter((f) => f.category === category);
      return {
        category,
        files,
        lines: files.reduce((sum, f) => sum + f.additions + f.deletions, 0),
      };
    })
    .filter((group) => group.files.length > 0);
  const total = groups.reduce((sum, group) => sum + group.lines, 0);
  const incomplete = detail.fileStatus === "partial" || detail.files !== detail.changedFiles.length;
  return (
    <section className="space-y-3">
      <h3 className="font-semibold text-white">
        Changed files <span className="ml-1 font-normal text-gray-400">{count(detail.files)}</span>
      </h3>
      {incomplete && (
        <p className="text-xs text-amber-300">
          File data incomplete. Showing {detail.changedFiles.length} of {detail.files} files.
        </p>
      )}
      {!groups.length ? (
        <p className="text-gray-400">
          {detail.files ? "No file details available." : "No files changed."}
        </p>
      ) : (
        <>
          {total > 0 && (
            <div aria-hidden="true" className="flex h-2 overflow-hidden rounded-full">
              {groups.map(({ category, lines }) => (
                <div
                  key={category}
                  className={categoryStyle[category].color}
                  style={{ width: `${(lines * 100) / total}%` }}
                />
              ))}
            </div>
          )}
          <div className="overflow-hidden rounded-lg bg-white/5">
            {groups.map((group) => (
              <FileGroup key={group.category} {...group} total={total} />
            ))}
          </div>
          <p className="text-xs text-gray-400">
            Grouped by path. Lines include additions and deletions in the listed files.
          </p>
        </>
      )}
    </section>
  );
}

function Description({ body }: { body: string }) {
  const [expanded, setExpanded] = useState(false);
  const [long, setLong] = useState(false);
  const previewHeight = 176;
  return (
    <section className="space-y-2">
      <h3 className="font-semibold text-white">Description</h3>
      <div
        className="overflow-hidden"
        style={{ maxHeight: expanded ? undefined : previewHeight }}
        onFocus={() => {
          if (long) setExpanded(true);
        }}
      >
        <div
          ref={(node) => {
            if (!node) return;
            const observer = new ResizeObserver(() => setLong(node.scrollHeight > previewHeight));
            observer.observe(node);
            return () => observer.disconnect();
          }}
          className="leading-relaxed text-gray-300 [overflow-wrap:anywhere] [&_a]:text-blue-400 [&_a:hover]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_code]:rounded [&_code]:bg-white/10 [&_code]:px-1 [&_code]:text-xs [&_li]:ml-5 [&_ol]:list-decimal [&_p]:mb-2 [&_pre]:overflow-auto [&_pre]:bg-gray-950 [&_pre]:p-3 [&_table]:block [&_table]:overflow-auto [&_td]:p-1 [&_ul]:list-disc [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold"
        >
          <Markdown
            options={{
              disableParsingRawHTML: true,
              // Only link explicit Markdown links, not URLs inside escaped HTML.
              disableAutoLink: true,
              // Keep untrusted PR content inert. Don't request tracking pixels or relative app URLs.
              overrides: {
                img: ({ alt }: { alt?: string }) => <span>{alt}</span>,
                a: ({ href, children }: { href?: string; children?: React.ReactNode }) =>
                  href && /^https?:\/\//i.test(href) ? (
                    <a href={href} target="_blank" rel="noreferrer">
                      {children}
                    </a>
                  ) : (
                    <>{children}</>
                  ),
              },
            }}
          >
            {body}
          </Markdown>
        </div>
      </div>
      {long && (
        <button
          className="text-xs font-medium text-blue-400"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </section>
  );
}

const reviewLabels = {
  APPROVED: "Approved",
  COMMENTED: "Commented",
  DISMISSED: "Dismissed",
  CHANGES_REQUESTED: "Changes requested",
};

// This view owns no route, request, or dialog state. It can also render in a page or a modal.
export function ChangeDetail({ detail }: { detail: Detail }) {
  return (
    <article className="space-y-6 text-sm text-gray-300">
      <header className="space-y-3 [overflow-wrap:anywhere]">
        <h2 className="text-xl font-semibold tracking-tight text-white">{detail.title}</h2>
        <p>
          <strong className="font-medium text-white">{detail.author}</strong> · Merged{" "}
          <time dateTime={detail.merged}>{date.format(new Date(detail.merged))}</time>
        </p>
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-gray-400">
          <GitBranch className="size-3.5" />
          {detail.sourceBranch}
          <ArrowRight className="size-3.5" />
          {detail.targetBranch}
        </div>
        {detail.labels.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {detail.labels.map((label) => (
              <span
                key={label}
                className="rounded-full border border-white/15 px-2 py-0.5 text-xs text-gray-300"
              >
                {label}
              </span>
            ))}
          </div>
        )}
      </header>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-white/10 py-3 tabular-nums">
        <span>
          <span className="text-emerald-400">+{count(detail.additions)}</span>{" "}
          <span className="text-rose-400">−{count(detail.deletions)}</span>
        </span>
        <span>
          {detail.commits} {detail.commits === 1 ? "commit" : "commits"}
        </span>
        <span>
          {detail.rounds ?? "—"} review {detail.rounds === 1 ? "round" : "rounds"}
        </span>
      </div>
      {detail.description?.trim() && <Description body={detail.description} />}
      <FileComposition detail={detail} />
      <section className="space-y-3">
        <h3 className="font-semibold text-white">Review & merge</h3>
        <dl className="grid grid-cols-3 gap-3 rounded-lg bg-white/5 p-4">
          {[
            ["First review", detail.firstReview],
            ["Approval", detail.effectiveApproval],
            ["Merge", detail.merged],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-gray-400">{label}</dt>
              <dd className="mt-1 font-medium tabular-nums text-white">
                {elapsed(detail.created, value)}
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-gray-400">
          From opening on {date.format(new Date(detail.created))}. Review and effective approval
          times use human activity.
        </p>
        {detail.reviewers.length > 0 ? (
          <>
            <h4 className="pt-1 text-xs font-medium text-gray-400">
              Latest submission per reviewer
            </h4>
            {detail.reviewers.map(({ login, state }) => (
              <div key={login} className="flex items-center justify-between gap-2">
                <span className="break-all">{login}</span>
                <span
                  className={`shrink-0 text-xs ${state === "APPROVED" ? "text-emerald-400" : state === "CHANGES_REQUESTED" ? "text-amber-300" : "text-gray-400"}`}
                >
                  {reviewLabels[state]}
                </span>
              </div>
            ))}
          </>
        ) : (
          <p className="text-gray-400">No submitted reviews recorded.</p>
        )}
      </section>
    </article>
  );
}
