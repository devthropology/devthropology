import { AuthorAssociation } from "./authorAssociation.ts";
import { UserSchema } from "./user.ts";
import { DateSchema } from "./dateSchema.ts";
import { z } from "zod";
import { State } from "./state.ts";
import { HydratedPullRequestSchema } from "./hydratedPullRequest.ts";
import { IssueType } from "./issueType.ts";

const PullRequestLinkSchema = z.object({
  url: z.string(),
});
const IssueLabelSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  color: z.string().nullish(),
});

// Only replace a label snapshot when every label has an ID and name. GitHub
// also allows strings and partial objects; treat those lists as unobserved.
const IssueLabelsSchema = z
  .array(IssueLabelSchema)
  .or(z.array(z.union([z.string(), IssueLabelSchema.partial()])).transform(() => undefined));

export const BasicIssueSchema = z.object({
  user: UserSchema,

  title: z.string(),
  number: z.number(),
  state: z.nativeEnum(State),
  body: z.string().nullable(),
  author_association: z.nativeEnum(AuthorAssociation).nullish(),
  labels: IssueLabelsSchema.optional(),

  created_at: DateSchema,
  updated_at: DateSchema,
  closed_at: DateSchema.nullable(),

  pull_request: PullRequestLinkSchema.optional(),
});

export const HydratedIssueSchema = BasicIssueSchema.extend({
  hydrated_pull_request: HydratedPullRequestSchema.optional(),
  type: z.nativeEnum(IssueType),
});

// Define type aliases for convenience
export type BasicIssue = z.infer<typeof BasicIssueSchema>;
export type HydratedIssue = z.infer<typeof HydratedIssueSchema>;
