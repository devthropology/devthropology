export class RateExceededError extends Error {
  readonly retryAt: number;

  constructor(
    deadline: number,
    readonly secondary = false,
  ) {
    // GitHub recommends at least a minute when there is no valid retry hint.
    const retryAt =
      deadline > Date.now() && Number.isFinite(new Date(deadline).getTime())
        ? deadline
        : Date.now() + 60_000;
    super(
      `GitHub ${secondary ? "secondary " : ""}rate limit exceeded. Retry after ${new Date(retryAt).toISOString()}.`,
    );
    this.retryAt = retryAt;
  }

  // A short Retry-After may have elapsed while other requests were draining.
  // It still rules out rotating keys for this run.
  static fromSettled(
    results: readonly PromiseSettledResult<unknown>[],
  ): RateExceededError | undefined {
    let primary: RateExceededError | undefined;
    for (const result of results) {
      if (result.status !== "rejected" || !(result.reason instanceof RateExceededError)) continue;
      if (result.reason.secondary) return result.reason;
      primary ??= result.reason;
    }
    return primary;
  }

  static async fromResponse(response: Response): Promise<RateExceededError | undefined> {
    if (response.status !== 403 && response.status !== 429) return;
    const headers = response.headers;
    const retryAfter = headers.get("retry-after");
    const exhausted = headers.get("x-ratelimit-remaining") === "0";
    const body = retryAfter ? "" : await response.clone().text();
    if (response.status === 403 && !exhausted && !retryAfter && !/rate limit/i.test(body)) {
      return; // A permission denial is not a reason to rotate keys.
    }

    // Only rotate credentials for a known primary quota exhaustion. A secondary
    // throttle or explicit Retry-After stops the entire scheduled run.
    const primary = exhausted || /API rate limit exceeded/i.test(body);
    const secondary = !primary || retryAfter !== null || /secondary rate limit/i.test(body);
    const now = Date.now();
    const reset = Number(headers.get("x-ratelimit-reset")) * 1000;
    const retry =
      retryAfter && /^\d+$/.test(retryAfter)
        ? now + Number(retryAfter) * 1000
        : Date.parse(retryAfter ?? "");
    return new RateExceededError(
      Math.max(primary && reset > now ? reset : 0, retry > now ? retry : 0),
      secondary,
    );
  }
}
