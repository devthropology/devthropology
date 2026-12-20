import { z } from "zod";
import { changeDetailSchema } from "./changes.ts";

const file = changeDetailSchema.shape.changedFiles.element;
const evidenceFile = z.discriminatedUnion("selection", [
  file.extend({ selection: z.literal("included"), patch: z.string() }),
  file.extend({
    selection: z.enum(["missing", "no_changes", "generated", "budget"]),
    patch: z.null(),
  }),
]);

export const evidencePreviewSchema = changeDetailSchema
  .pick({
    number: true,
    title: true,
    description: true,
    sourceBranch: true,
    targetBranch: true,
    files: true,
    fileStatus: true,
  })
  .extend({
    descriptionTruncated: z.boolean(),
    patchStatus: z.enum(["complete", "partial", "unavailable"]).nullable(),
    patchBytes: z.int().nonnegative(),
    patchLimit: z.int().positive(),
    changedFiles: z.array(evidenceFile),
  });

export type EvidencePreview = z.infer<typeof evidencePreviewSchema>;
