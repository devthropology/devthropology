import { cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it } from "vitest";
import { Sidebar } from "./Sidebar";

afterEach(cleanup);

it.each(["demo", "user", "admin", "superuser"])(
  "hides Changes for demos and keeps combined reports out of navigation: %s",
  (role) => {
    const router = createMemoryRouter(
      [
        {
          path: "/app",
          Component: () => (
            <Sidebar
              user={{ userId: "u1", username: "test", role, token: "test-token" }}
              repositories={[]}
              selectedRepository={{ id: "abcd", org: "org", name: "demo" }}
              initialRailMode={false}
              isMobileOpen={false}
              onMobileClose={() => {}}
              isCompactLayout={false}
              enableLayoutTransitions={false}
            />
          ),
        },
      ],
      { initialEntries: ["/app"] },
    );
    render(<RouterProvider router={router} />);
    expect(screen.queryByRole("link", { name: "Combined Reports" })).toBeNull();
    expect(screen.getByRole("link", { name: "Home" })).toBeTruthy();
    const changes = screen.queryByRole("link", { name: "Changes" });
    if (role !== "demo") {
      expect(changes?.getAttribute("href")).toBe("/app/r/abcd/explore/changes");
    } else {
      expect(changes).toBeNull();
    }
    router.dispose();
  },
);
