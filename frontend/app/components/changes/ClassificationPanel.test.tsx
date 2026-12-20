import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ClassificationPanel } from "./ClassificationPanel";

const plan = {
  configured: true,
  model: "gpt-6.2-sol",
  effort: "high",
  version: "v1",
  revision: "a".repeat(64),
  included: 1,
  files: 1,
  patchBytes: 120,
  incomplete: false,
  historyWarning: null,
  history: [],
  title: "Updates",
};
const path = "/app/api/repository/abcd/changes/1?view=classification";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("sends one request per click and uses the updated revision for a rerun", async () => {
  const run = {
    startedAt: "2026-12-01T00:00:00.000Z",
    durationMs: 801,
    model: plan.model,
    version: "v1",
    effort: "high",
    usage: {
      input: 500,
      output: 100,
      cached: 0,
      cacheWrite: 0,
      reasoning: 25,
      estimatedUsd: 0.002,
      ratesPerMillion: { input: 2, output: 10, cached: 0.1, cacheWrite: 2.5 },
    },
    result: {
      status: "completed",
      findings: {
        summary: "Removed an old flag.",
        audience: "Operators",
        purpose: "maintenance",
        maintenanceType: "cleanup",
        runtimeEffect: "internal",
        rationale: "Changed log output.",
        changes: [],
        confidence: "medium",
        limitations: [],
      },
    },
  };
  const nextRevision = "b".repeat(64);
  const request = vi.fn(async () =>
    Response.json({ ...plan, revision: nextRevision, history: [run] }),
  );
  vi.stubGlobal("fetch", request);
  const onSaved = vi.fn();
  render(<ClassificationPanel initial={plan} path={path} onSaved={onSaved} />);
  const button = screen.getByRole("button", {
    name: "Classify PR",
    description: /one paid request/,
  });
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(screen.queryByRole("button")).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith(
    path,
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ confirm: "send-to-openai", revision: plan.revision }),
    }),
  );
  await screen.findByText("Removed an old flag.");
  expect(onSaved).toHaveBeenCalledTimes(1);
  const controls = screen.getByText("Model, cost and rerun");
  expect(controls.closest("details")?.open).toBe(false);
  fireEvent.click(controls);
  expect(request).toHaveBeenCalledTimes(1);
  expect(screen.getByText("$0.00200")).toBeTruthy();
  expect(screen.getByText(/25 reasoning tokens/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Classify again" }));
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenLastCalledWith(
    path,
    expect.objectContaining({
      body: JSON.stringify({ confirm: "send-to-openai", revision: nextRevision }),
    }),
  );
  await screen.findByRole("button", { name: "Classify again" });
});

it("shows version-specific fields and citations without inventing them on older runs", () => {
  const common = {
    durationMs: 1,
    model: plan.model,
    effort: "high",
    usage: null,
  };
  const findings = {
    summary: "Changed a default.",
    audience: "Callers",
    purpose: "maintenance" as const,
    maintenanceType: "cleanup" as const,
    runtimeEffect: "behavior_change" as const,
    rationale: "Removed a fallback.",
    limitations: [],
    changes: [
      {
        relation: "separate" as const,
        effect: "behavior_change" as const,
        summary: "Fallback",
        files: ["settings.ts"],
      },
    ],
  };
  render(
    <ClassificationPanel
      path={path}
      initial={{
        ...plan,
        history: [
          {
            ...common,
            version: "v1-abc",
            startedAt: "2026-12-01T00:01:00Z",
            result: {
              status: "completed",
              findings: {
                ...findings,
                confidence: { purpose: "high", runtimeEffect: "medium" },
                deliveryStage: "retirement",
                characteristics: ["migration"],
                complexity: "straightforward",
                complexityReason: "One literal.",
                testChanges: "limited",
                testReason: "Only one path tested.",
              },
            },
          },
          {
            ...common,
            version: "preview1-def",
            previousInput: true,
            startedAt: "2026-12-01T00:00:00Z",
            result: {
              status: "completed",
              findings: { ...findings, confidence: "high" },
            },
          },
        ],
      }}
    />,
  );
  expect(screen.getByText("Mixed")).toBeTruthy();
  expect(screen.getByText("Changed a default.").closest("details")).toBeNull();
  const why = screen.getByText("Why these labels?");
  expect(why.closest("details")?.open).toBe(false);
  fireEvent.click(why);
  expect(screen.getByText("Medium confidence").closest("details")?.open).toBe(true);
  expect(screen.getByText("Retirement")).toBeTruthy();
  expect(screen.getByText("Only one path tested.")).toBeTruthy();
  fireEvent.click(screen.getByText("1 supporting file"));
  expect(screen.getByText("settings.ts").closest("details")?.open).toBe(true);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "1" } });
  expect(screen.getByText(/used different evidence/)).toBeTruthy();
  expect(screen.getByText("Model confidence")).toBeTruthy();
  expect(screen.queryByText("Delivery stage")).toBeNull();
  expect(screen.queryByText("Only one path tested.")).toBeNull();
});

it("does not offer paid calls without patches or a key", () => {
  const { rerender } = render(
    <ClassificationPanel initial={{ ...plan, included: 0 }} path={path} />,
  );
  expect(screen.getByText(/No patches/)).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
  rerender(
    <ClassificationPanel key="missing" initial={{ ...plan, configured: false }} path={path} />,
  );
  expect(screen.getByText(/OPENAI_API_KEY/)).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});
