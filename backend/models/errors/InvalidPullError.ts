export class InvalidPullError extends Error {
  readonly issueClosedAt: Date | null;

  constructor(pullRequest: number, issueClosedAt: Date | null = null) {
    super("Pull request " + pullRequest + " not found");
    this.issueClosedAt = issueClosedAt;
  }
}
