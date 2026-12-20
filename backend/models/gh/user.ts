import { z } from "zod";

export type User = z.infer<typeof UserSchema>;
export const UserSchema = z.object({
  id: z.number(),
  email: z.string().nullish(),
  login: z.string(),
  type: z.string().nullish(),
});

export const GHOST_USER: User = {
  id: 10137,
  login: "ghost",
};

export const UNKNOWN_USER: User = {
  id: -1,
  login: "unknown.",
};

// Unknown and deleted accounts are not confirmed bots.
export function isGithubBot(user: Pick<User, "type"> | null | undefined): boolean {
  return user?.type === "Bot";
}
