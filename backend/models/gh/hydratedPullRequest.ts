import { PullRequestSchema } from "./pullRequest.ts";
import { CommitSchema } from "./commit.ts";
import { z } from "zod";
import { ReviewSchema } from "./review.ts";
import { GhCommentSchema, GhIssueCommentSchema } from "./comment.ts";
import { SyncFileSchema } from "./file.ts";

export type HydratedPullRequest = z.infer<typeof HydratedPullRequestSchema>;
export const HydratedPullRequestSchema = PullRequestSchema.omit({ base: true, head: true }).extend({
  sourceBranch: z.string(),
  targetBranch: z.string(),
  headSha: z.string().nullish(),
  baseSha: z.string().nullish(),
  commentList: z.array(GhCommentSchema),
  commitList: z.array(CommitSchema),
  reviews: z.array(ReviewSchema),
  files: z.array(SyncFileSchema),
  issueCommentList: z.array(GhIssueCommentSchema),
});
