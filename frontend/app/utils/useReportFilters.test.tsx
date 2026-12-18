import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { EnhancedDateRangePicker } from "../components/ui/EnhancedDateRangePicker";
import { shouldRevalidateReport, useReportFilters } from "./useReportFilters";

function Filters() {
  const { dateRange, handleDateRangeChange, toggleUser, toggleTeam } = useReportFilters([]);
  return (
    <>
      <EnhancedDateRangePicker value={dateRange} onChange={handleDateRangeChange} />
      <button onClick={() => toggleUser("alice")}>Alice</button>
      <button onClick={() => toggleUser("bob")}>Bob</button>
      <button onClick={() => toggleTeam("core")}>Core</button>
    </>
  );
}

function setup() {
  vi.useFakeTimers();
  let finishLoad!: () => void;
  const pending = new Promise<void>((resolve) => {
    finishLoad = resolve;
  });
  const loader = vi.fn(async () => {
    await pending;
    return null;
  });
  const initial = "/report?startDate=2026-04-10&endDate=2026-09-27";
  const router = createMemoryRouter(
    [
      {
        id: "report",
        path: "/report",
        Component: Filters,
        loader,
        shouldRevalidate: shouldRevalidateReport,
      },
    ],
    { initialEntries: [initial], hydrationData: { loaderData: { report: null } } },
  );
  render(<RouterProvider router={router} />);
  const editMonth = () =>
    fireEvent.keyDown(screen.getAllByRole("spinbutton")[0], { key: "ArrowUp" });
  const params = () => new URLSearchParams(router.state.location.search);
  return { router, editMonth, params, loader, finishLoad };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("keeps a typed date when a user is selected during the picker debounce", async () => {
  const { editMonth, params, finishLoad } = setup();
  finishLoad();
  editMonth();
  await act(() => vi.advanceTimersByTimeAsync(700));
  await act(async () => {
    fireEvent.click(screen.getByText("Alice"));
  });
  // The user change must not restart the picker's one-second debounce.
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(params().get("startDate")).toBe("2026-05-10");
  expect(params().get("users")).toBe("alice");
});

it("keeps both quick selections without interrupting a date load", async () => {
  const { editMonth, params, finishLoad, loader, router } = setup();
  editMonth();
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(router.state.navigation.state).toBe("loading");
  await act(async () => {
    fireEvent.click(screen.getByText("Alice"));
    fireEvent.click(screen.getByText("Bob"));
  });
  await act(async () => finishLoad());
  expect(params().get("startDate")).toBe("2026-05-10");
  expect(params().get("users")).toBe("alice,bob");
  expect(loader).toHaveBeenCalledTimes(1);
  await act(() => router.navigate(-1));
  expect(params().has("users")).toBe(false);
});

it("keeps the new dates when a team selection overlaps a date load", async () => {
  const { editMonth, params, finishLoad } = setup();
  editMonth();
  await act(() => vi.advanceTimersByTimeAsync(1000));
  fireEvent.click(screen.getByText("Core"));
  await act(() => vi.advanceTimersByTimeAsync(900));
  await act(async () => finishLoad());
  await act(() => vi.advanceTimersByTimeAsync(900));
  expect(params().get("startDate")).toBe("2026-05-10");
  expect(params().get("teams")).toBe("core");
});
