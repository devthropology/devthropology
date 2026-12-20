export const label = (value: string) =>
  value.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

const color = {
  feature: "bg-blue-400/10 text-blue-300",
  bug_fix: "bg-amber-400/10 text-amber-300",
  maintenance: "bg-violet-400/10 text-violet-300",
  test_only: "bg-teal-400/10 text-teal-300",
  unclear: "bg-white/5 text-gray-300",
};

export function purposeBadge(purpose: keyof typeof color) {
  return `inline-block whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium ${color[purpose]}`;
}

export function characteristics(findings: {
  characteristics: string[];
  changes: { relation: string; effect: string }[];
}) {
  const tags = new Set(findings.characteristics);
  if (findings.changes.some((c) => c.relation === "separate" && c.effect === "behavior_change")) {
    tags.add("mixed");
  }
  return [...tags];
}
