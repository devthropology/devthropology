import { UserSchema } from "./user.ts";
import { DateSchema } from "./dateSchema.ts";
import { z } from "zod";

// GitHub can return null or {} when an account is not linked to a commit.
const linkedUser = z.union([UserSchema, z.strictObject({}).transform(() => null)]).nullish();

const GhNullableCommitSchema = z.object({
  author: linkedUser,
  committer: linkedUser,
  parents: z.array(z.object({ sha: z.string() })).optional(),
  sha: z.string(),
  commit: z.object({
    message: z.string(),
    author: z.object({ date: DateSchema.nullish() }).nullish(),
    committer: z.object({
      date: DateSchema,
    }),
  }),
});
export const NullableCommitSchema = GhNullableCommitSchema.transform((data) => ({
  author: data.author,
  committer: data.committer,
  authoredAt: data.commit.author?.date,
  parentCount: data.parents?.length,
  commitSha: data.sha,
  commitTitle: data.commit.message,
  commitTime: data.commit.committer.date,
}));

export type NullableCommit = z.infer<typeof NullableCommitSchema>;

export const CommitSchema = z.object({
  user: UserSchema,
  author: UserSchema.nullish(),
  committer: UserSchema.nullish(),
  authoredAt: DateSchema.nullish(),
  parentCount: z.number().int().nonnegative().optional(),
  commitSha: z.string(),
  commitTitle: z.string(),
  commitTime: DateSchema,
});
export type Commit = z.infer<typeof CommitSchema>;
