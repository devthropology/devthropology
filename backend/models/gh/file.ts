import { z } from "zod";

export type File = z.infer<typeof FileSchema>;

export const FileSchema = z.object({
  filename: z.string(),
  status: z.string(),
  additions: z.number(),
  deletions: z.number(),
  changes: z.number(),
  previous_filename: z.string().optional(),
});

// Keep source code out of the metadata-only file lookup used by debug routes.
export const SyncFileSchema = FileSchema.extend({
  sha: z.string().nullish(),
  patch: z
    .string()
    .transform((text) => text.replaceAll("\u0000", ""))
    .nullish(),
});
