import { z } from "zod";
import { classificationSummarySchema } from "./prClassification.ts";

export const changesPageSize = 50;
export const changesTimeZone = "America/New_York";

const selection = z
  .string()
  .default("")
  .transform((value) => [
    ...new Set(
      value
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ]);
const date = z.iso.date().refine((value) => value >= "1000-01-01");

export const changesQuerySchema = z
  .object({
    table: z.enum(["overview", "classification"]).default("overview"),
    purpose: classificationSummarySchema.shape.purpose
      .or(z.enum(["classified", "unclassified"]))
      .optional(),
    effect: classificationSummarySchema.shape.runtimeEffect.optional(),
    startDate: date,
    endDate: date,
    users: selection,
    teams: selection,
    q: z.string().trim().max(256).default(""),
    sort: z.enum(["title", "author", "lines", "files", "rounds", "merged"]).default("merged"),
    direction: z.enum(["asc", "desc"]).default("desc"),
    page: z.coerce.number().int().min(1).max(1000000).default(1),
  })
  .refine(({ table, purpose, effect }) =>
    table === "classification" ? !(purpose === "unclassified" && effect) : !purpose && !effect,
  )
  .refine(({ startDate, endDate }) => startDate <= endDate)
  .refine(({ users, teams }) => !users.length || !teams.length);

export type ChangesQuery = z.infer<typeof changesQuerySchema>;

const timestamp = z.iso.datetime({ offset: true });
const changeSummarySchema = z.object({
  number: z.number().int(),
  title: z.string(),
  author: z.string(),
  additions: z.number().int(),
  deletions: z.number().int(),
  files: z.number().int(),
  rounds: z.number().int().nullable(),
  merged: timestamp,
  classification: z
    .union([
      classificationSummarySchema,
      z.enum(["pending", "failed", "no_patches", "unclassified"]),
    ])
    .optional(),
});

export const changesResponseSchema = z.object({
  previousNumber: z.number().int().nullable(),
  nextNumber: z.number().int().nullable(),
  coverage: z
    .object({ classified: z.int().nonnegative(), total: z.int().nonnegative() })
    .optional(),
  total: z.number().int().nonnegative(),
  authors: z.array(z.string()),
  teams: z.array(z.object({ slug: z.string(), name: z.string() })),
  rows: z.array(changeSummarySchema),
});

export type ChangesResponse = z.infer<typeof changesResponseSchema>;

export const changeNumberSchema = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .transform(Number)
  .pipe(z.number().max(2147483647));

export const fileCategories = ["production", "test", "build", "docs", "generated"] as const;
export type FileCategory = (typeof fileCategories)[number];

export const changeDetailSchema = changeSummarySchema.extend({
  created: timestamp,
  sourceBranch: z.string(),
  targetBranch: z.string(),
  description: z.string().nullable(),
  labels: z.array(z.string()),
  commits: z.number().int(),
  firstReview: timestamp.nullable(),
  effectiveApproval: timestamp.nullable(),
  reviewers: z.array(
    z.object({
      login: z.string(),
      state: z.enum(["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED"]),
    }),
  ),
  fileStatus: z.enum(["complete", "partial"]).nullable(),
  changedFiles: z.array(
    z.object({
      path: z.string(),
      previousPath: z.string().nullable(),
      additions: z.number().int(),
      deletions: z.number().int(),
      status: z.string(),
      category: z.enum(fileCategories),
    }),
  ),
});
export type ChangeDetail = z.infer<typeof changeDetailSchema>;
