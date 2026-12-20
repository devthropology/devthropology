import { z } from "zod";

export const classifierVersion = "v1";

const purpose = z.enum(["feature", "bug_fix", "maintenance", "test_only", "unclear"]);
const effect = z.enum(["none", "internal", "rollout_dependent", "behavior_change", "unclear"]);

const confidence = z.enum(["low", "medium", "high"]);

// Never require new findings on old runs, or backfill them with invented judgments.
const previewFindings = z.strictObject({
  summary: z.string(),
  audience: z.string(),
  changes: z
    .array(
      z.strictObject({
        summary: z.string(),
        relation: z.enum(["core", "supporting", "separate"]),
        effect,
        files: z.array(z.string()).max(5),
      }),
    )
    .max(6),
  purpose,
  maintenanceType: z.enum([
    "refactor",
    "cleanup",
    "build_dependencies",
    "configuration",
    "observability",
    "tooling",
    "documentation",
    "other",
    "not_applicable",
  ]),
  runtimeEffect: effect,
  rationale: z.string(),
  confidence,
  limitations: z.array(z.string()).max(4),
});

// The first preview predates resolved file references and richer findings.
export const findingsSchema = previewFindings.extend({
  confidence: z.strictObject({ purpose: confidence, runtimeEffect: confidence }),
  deliveryStage: z.enum([
    "standalone",
    "groundwork",
    "enablement",
    "cutover",
    "retirement",
    "unclear",
  ]),
  characteristics: z
    .array(
      z.enum(["performance", "reliability", "observability", "mechanical", "migration", "revert"]),
    )
    .max(6),
  complexity: z.enum(["straightforward", "some_judgment", "tricky", "unclear"]),
  complexityReason: z.string(),
  testChanges: z.enum(["targeted", "limited", "absent", "not_needed", "unclear"]),
  testReason: z.string(),
  limitations: z.array(z.string()).max(2),
});

// Keep only label fields in the list response. The drawer loads full findings.
export const classificationSummarySchema = z.object({
  purpose,
  runtimeEffect: effect,
  complexity: findingsSchema.shape.complexity,
  testChanges: findingsSchema.shape.testChanges,
  characteristics: findingsSchema.shape.characteristics,
  changes: z.array(
    z.object({
      relation: findingsSchema.shape.changes.element.shape.relation,
      effect,
    }),
  ),
});

const tokens = z.int().nonnegative();
const usageSchema = z.object({
  input: tokens,
  cached: tokens,
  cacheWrite: tokens,
  output: tokens,
  reasoning: tokens.nullable(),
  ratesPerMillion: z.object({
    input: z.number(),
    cached: z.number(),
    cacheWrite: z.number(),
    output: z.number(),
  }),
  estimatedUsd: z.number().nonnegative(),
});

export const runSchema = z.object({
  startedAt: z.iso.datetime(),
  durationMs: z.number().nonnegative(),
  version: z.string(),
  model: z.string(),
  effort: z.string(),
  usage: usageSchema.nullable(),
  result: z.discriminatedUnion("status", [
    z.object({
      status: z.literal("completed"),
      findings: z.union([findingsSchema, previewFindings]),
    }),
    z.object({ status: z.literal("failed"), error: z.string() }),
  ]),
});

export const classificationSchema = z.object({
  title: z.string(),
  model: z.string(),
  effort: z.string(),
  version: z.string(),
  configured: z.boolean(),
  revision: z.string(),
  included: tokens,
  files: tokens,
  patchBytes: tokens,
  incomplete: z.boolean(),
  historyWarning: z.enum(["pending", "unreadable"]).nullable(),
  history: z.array(runSchema.extend({ previousInput: z.boolean().optional() })),
});

export const confirmationSchema = z.strictObject({
  confirm: z.literal("send-to-openai"),
  revision: z.string().regex(/^[0-9a-f]{64}$/),
});

export type Classification = z.infer<typeof classificationSchema>;
export type ClassificationRun = z.infer<typeof runSchema>;
