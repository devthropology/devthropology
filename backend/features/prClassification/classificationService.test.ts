import { createSqlClient } from "../../repository/sqlClient.ts";
import { getCleanTestDatabase } from "../../testUtils/testDatabase.ts";
import { ClassificationRepository } from "./classificationRepository.ts";
import { Hono } from "hono";
import { expect, test, vi } from "vitest";
import { classificationSchema } from "../../../shared/models/prClassification.ts";
import type { EvidencePreview } from "../../../shared/models/prEvidence.ts";
import { encodeRepositoryId, resolveRepositoryRef } from "../../repositoryPublicId.ts";
import { registerChangesRoutes } from "../changes/changesRoutes.ts";
import { createClassificationService } from "./classificationService.ts";
import { classifyWithSol, priceUsage } from "./sol.ts";

const evidence: EvidencePreview = {
  title: "Cleanup",
  number: 12,
  sourceBranch: "topic",
  targetBranch: "main",
  description: "Author claim",
  descriptionTruncated: false,
  files: 1,
  fileStatus: "complete",
  patchStatus: "complete",
  patchBytes: 12,
  patchLimit: 200000,
  changedFiles: [
    {
      path: "config.ts",
      previousPath: null,
      status: "modified",
      category: "production",
      additions: 1,
      deletions: 0,
      selection: "included",
      patch: "+privateText",
    },
  ],
};
const findings = {
  purpose: "maintenance",
  maintenanceType: "cleanup",
  runtimeEffect: "behavior_change",
  summary: "Removed legacy settings.",
  audience: "Users with default settings",
  rationale: "Cleanup changes the fallback.",
  confidence: { purpose: "high", runtimeEffect: "medium" },
  deliveryStage: "retirement",
  characteristics: [],
  complexity: "straightforward",
  complexityReason: "A local edit to the fallback.",
  testChanges: "absent",
  testReason: "No tests changed.",
  limitations: [],
  changes: [
    { relation: "core", summary: "New fallback", effect: "behavior_change", files: ["config.ts"] },
  ],
};
const providerFindings = {
  ...findings,
  changes: [{ relation: "core", summary: "New fallback", effect: "behavior_change", fileIds: [1] }],
};
const usage = {
  input_tokens: 1000,
  input_tokens_details: { cached_tokens: 200, cache_write_tokens: 100 },
  output_tokens: 300,
  output_tokens_details: { reasoning_tokens: 200 },
};
const reply = (part: unknown) =>
  Response.json({
    model: "gpt-6.2-sol",
    status: "completed",
    usage,
    output: [{ type: "reasoning" }, { type: "message", content: [part] }],
  });

test("prices each token once, applies long-context rates and distinguishes unknown usage", () => {
  // 700 ordinary, 200 reads, 100 writes and 300 output (including 200 reasoning).
  expect(priceUsage(usage)?.estimatedUsd).toBeCloseTo(0.00467, 8);
  expect(priceUsage({ ...usage, input_tokens: 272000 })?.ratesPerMillion.input).toBe(2);
  expect(priceUsage({ ...usage, input_tokens: 272001 })?.ratesPerMillion.output).toBe(15);
  expect(priceUsage({ ...usage, input_tokens: 1 })).toBeNull();
  expect(priceUsage(undefined)).toBeNull();
});

test("requires repository permission and a confirmed current preview, retaining failed and successful attempts", async (ctx) => {
  const sql = createSqlClient(await getCleanTestDatabase());
  ctx.onTestFinished(() => sql.end());
  await sql.unsafe(`
    INSERT INTO repository (repository_id, org, name) VALUES (1,'org','one'), (2,'org','two');
    INSERT INTO "user" (user_id, gh_user_id, gh_login) VALUES (1,1,'author');
    INSERT INTO issue (issue_id,repository_id,user_id,gh_issue_id,title,state,created_at,updated_at,issue_type_id)
      VALUES (1,1,1,12,'Cleanup','closed',now(),now(),2),(2,2,1,12,'Other','closed',now(),now(),2);
    INSERT INTO pull_request (pull_request_id,issue_id,merged_at,changed_files,source_branch,target_branch,
      comment_count,review_comment_count,commit_count,additions,deletions)
      VALUES (1,1,now(),1,'branch','main',0,0,1,1,0),(2,2,now(),1,'branch','main',0,0,1,1,0);
  `);
  const repository = new ClassificationRepository(sql);
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(reply({ type: "output_text", text: JSON.stringify(providerFindings) }))
    .mockResolvedValueOnce(new Response("private provider error", { status: 429 }));
  const classify = createClassificationService(repository, request);
  let role = "user";
  const getEvidence = vi.fn(async () => evidence);
  const app = new Hono();
  registerChangesRoutes(app, {
    authAndAuthzMiddleware: async (c, next) => {
      if (c.req.param("repositoryId") !== encodeRepositoryId(1)) return c.text("Denied", 403);
      c.set("user", { role });
      await next();
    },
    resolveRepositoryIdParam: (c) => resolveRepositoryRef(c.req.param("repositoryId")),
    getChangesRepository: () => ({ list: vi.fn(), detail: vi.fn() }),
    getEvidence,
    classify: (id, data, revision) => classify(id, data, "synthetic-key", revision),
  });
  const path = (id: number) =>
    `/api/repository/${encodeRepositoryId(id)}/explore/changes/12/classification`;
  const post = (revision: string, id = 1) =>
    app.request(path(id), {
      method: "POST",
      headers: { Authorization: "Bearer fixture", "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: "send-to-openai", revision }),
    });
  expect((await post("a".repeat(64))).status).toBe(403);
  role = "admin";
  expect((await post("a".repeat(64), 2)).status).toBe(403);
  expect((await app.request(path(1), { method: "POST" })).status).toBe(403);
  expect((await post("bad")).status).toBe(400);
  expect(getEvidence).not.toHaveBeenCalled();
  const plan = classificationSchema.parse(await (await app.request(path(1))).json());
  expect(plan.history).toEqual([]);
  expect((await post("a".repeat(64))).status).toBe(409);
  expect(request).not.toHaveBeenCalled();

  const first = classificationSchema.parse(await (await post(plan.revision)).json());
  expect(first.history[0].result).toEqual({ status: "completed", findings });
  expect(first.history[0].usage?.reasoning).toBe(200);
  expect((await post(plan.revision)).status).toBe(409);
  expect(request).toHaveBeenCalledTimes(1);
  const body = JSON.parse(String(request.mock.calls[0][1]?.body));
  expect(body).toMatchObject({
    model: "gpt-6.2-sol",
    reasoning: { effort: "high" },
    store: false,
    text: { format: { strict: true } },
  });
  expect(JSON.parse(body.input)).toEqual({
    ...evidence,
    changedFiles: [{ ...evidence.changedFiles[0], fileId: 1 }],
  });
  const second = classificationSchema.parse(await (await post(first.revision)).json());
  expect(second.history[0].result.status).toBe("failed");
  expect(second.history[1]).toEqual(first.history[0]);
  expect(request).toHaveBeenCalledTimes(2);
  expect(await classify(1, evidence, undefined)).toMatchObject({ history: second.history });
  expect(await classify(2, evidence, undefined)).toMatchObject({ history: [] });
  const edited = { ...evidence, title: "Edited" };
  expect(await classify(1, edited, undefined)).toMatchObject({
    history: second.history.map((run) => ({ ...run, previousInput: true })),
  });
  expect(await classify(1, edited, "fixture", second.revision)).toHaveProperty("error");
  expect(await repository.reserve("1", 3, "hash", {})).toBe(true);
  expect(await repository.reserve("1", 3, "hash", {})).toBe(false);
  const interrupted = classificationSchema.parse(await classify(1, evidence, "fixture"));
  expect(interrupted.historyWarning).toBe("pending");
  expect(interrupted.history).toEqual(second.history);
  expect(await classify(1, evidence, "fixture", interrupted.revision)).toHaveProperty("error");
  await sql`UPDATE pull_request_classification SET created_at = now() - interval '3 minutes'
    WHERE pull_request_id = 1 AND attempt = 3`;
  expect(await classify(1, evidence, "fixture")).toMatchObject({
    historyWarning: "unreadable",
    history: second.history,
  });
  expect(request).toHaveBeenCalledTimes(2);
  const rows = await sql`SELECT * FROM pull_request_classification ORDER BY attempt`;
  expect(rows).toHaveLength(3);
  expect(rows[0]).toMatchObject({ version: "v1", definition: { model: "gpt-6.2-sol" } });
  expect(JSON.stringify(rows)).not.toMatch(
    /privateText|synthetic-key|private provider error|Author claim/,
  );
});

test("keeps usage but rejects invalid citations, refusals and malformed output", async () => {
  for (const part of [
    {
      type: "output_text",
      text: JSON.stringify({
        ...providerFindings,
        changes: [{ ...providerFindings.changes[0], fileIds: [2] }],
      }),
    },
    { type: "refusal", refusal: "private" },
    { type: "output_text", text: "private" },
  ]) {
    const run = await classifyWithSol(evidence, "fixture", async () => reply(part));
    expect(run.result.status).toBe("failed");
    expect(run.usage?.input).toBe(1000);
    expect(JSON.stringify(run)).not.toContain("private");
  }
});
