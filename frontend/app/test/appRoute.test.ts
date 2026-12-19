// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ShouldRevalidateFunctionArgs } from "react-router";

const { fetchRepositoriesWithRetryMock, requireUserSessionMock } = vi.hoisted(() => ({
  fetchRepositoriesWithRetryMock: vi.fn(),
  requireUserSessionMock: vi.fn(),
}));

vi.mock("~/utils/repositoryRequests", () => ({
  fetchRepositoriesWithRetry: fetchRepositoriesWithRetryMock,
}));

vi.mock("~/utils/session.server", () => ({
  getDesktopSidebarRailModeFromCookie: () => false,
  logout: vi.fn(),
  requireUserSession: requireUserSessionMock,
}));

import { loader, shouldRevalidate } from "../routes/app";

function makeShouldRevalidateArgs(
  current: string,
  next: string,
  overrides: Partial<ShouldRevalidateFunctionArgs> = {},
): ShouldRevalidateFunctionArgs {
  return {
    currentUrl: new URL(current, "http://example.com"),
    nextUrl: new URL(next, "http://example.com"),
    currentParams: {},
    nextParams: {},
    defaultShouldRevalidate: true,
    ...overrides,
  };
}

describe("app layout route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireUserSessionMock.mockResolvedValue({
      userId: "1",
      username: "dan",
      role: "admin",
      token: "token-123",
    });
  });

  it("skips fetching repositories on exact /app index route", async () => {
    const result = await loader({
      request: new Request("http://example.com/app"),
      url: new URL("http://example.com/app"),
    } as Parameters<typeof loader>[0]);

    expect(fetchRepositoriesWithRetryMock).not.toHaveBeenCalled();
    expect(result.repositories).toEqual([]);
    expect(result.repositoriesError).toBe(false);
  });

  it("skips revalidation when navigating within the same repository", () => {
    expect(
      shouldRevalidate(makeShouldRevalidateArgs("/app/r/6khJ", "/app/r/6khJ/explore/contributors")),
    ).toBe(false);

    expect(
      shouldRevalidate(
        makeShouldRevalidateArgs(
          "/app/r/6khJ/reports/authors?startDate=2026-11-01",
          "/app/r/6khJ/reports/authors?startDate=2026-12-01",
        ),
      ),
    ).toBe(false);
  });

  it("revalidates on explicit refresh (same URL), repo switch, and mutations", () => {
    expect(shouldRevalidate(makeShouldRevalidateArgs("/app/r/6khJ", "/app/r/6khJ"))).toBe(true);

    expect(
      shouldRevalidate(
        makeShouldRevalidateArgs("/app/r/6khJ", "/app/r/other", {
          defaultShouldRevalidate: false,
        }),
      ),
    ).toBe(true);

    expect(
      shouldRevalidate(
        makeShouldRevalidateArgs("/app/settings", "/app/r/6khJ", {
          defaultShouldRevalidate: false,
        }),
      ),
    ).toBe(true);

    expect(
      shouldRevalidate(
        makeShouldRevalidateArgs("/app/r/6khJ", "/app/r/6khJ/admin/sync", {
          formMethod: "POST",
        }),
      ),
    ).toBe(true);
  });
});
