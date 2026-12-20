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

export function fileCoverage(files: z.infer<typeof SyncFileSchema>[], changedFiles: number) {
  const patches = new Map<string, string>();
  for (const file of files) {
    if (file.patch) patches.set(file.filename, file.patch);
  }
  const fileStatus = files.length === changedFiles ? "complete" : "partial";
  let patchStatus = fileStatus;
  if (fileStatus === "complete" && files.some((file) => file.changes > 0 && !file.patch)) {
    patchStatus = patches.size ? "partial" : "unavailable";
  }
  return { patches, fileStatus, patchStatus };
}
