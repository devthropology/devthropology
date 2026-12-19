import type { NodeHealth } from "../../../shared/models/fileSystemTree";

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export function formatCount(value: number) {
  return compact.format(value).replace("K", "k");
}

export function formatChange(value: number, sign: "+" | "−") {
  return value === 0 ? "0" : sign + formatCount(value);
}

export const healthLabels: Record<NodeHealth["state"], string> = {
  critical: "Unowned",
  warn: "Ownership Risk",
  caution: "Dormant",
  good: "Active",
  neutral: "Stable",
};
