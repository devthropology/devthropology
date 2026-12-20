import type { ChangesResponse } from "../../../../shared/models/changes";
import { TableCell } from "../ui/table";
import { characteristics, label, purposeBadge } from "./classificationLabels";

type Summary = ChangesResponse["rows"][number]["classification"];

const status = {
  pending: "In progress",
  failed: "Run failed",
  no_patches: "No patches",
  unclassified: "Not classified",
};

export function ClassificationCells({ summary }: { summary: Summary }) {
  if (!summary || typeof summary === "string") {
    return (
      <TableCell colSpan={4} className="px-3 text-xs text-gray-400">
        {status[summary ?? "unclassified"]}
      </TableCell>
    );
  }
  const tags = characteristics(summary);
  return (
    <>
      <TableCell className="px-3">
        <span className={purposeBadge(summary.purpose)}>{label(summary.purpose)}</span>
        {tags.length > 0 && (
          <div className="mt-1 text-xs text-gray-400">{tags.map(label).join(" · ")}</div>
        )}
        <div className="mt-1 text-xs text-gray-300 lg:hidden">
          <div>{label(summary.runtimeEffect)}</div>
          <div className="text-gray-400">Complexity: {label(summary.complexity)}</div>
          <div className="text-gray-400">Tests: {label(summary.testChanges)}</div>
        </div>
      </TableCell>
      <TableCell className="hidden px-3 lg:table-cell">{label(summary.runtimeEffect)}</TableCell>
      <TableCell className="hidden px-3 lg:table-cell">{label(summary.complexity)}</TableCell>
      <TableCell className="hidden px-3 lg:table-cell">{label(summary.testChanges)}</TableCell>
    </>
  );
}
