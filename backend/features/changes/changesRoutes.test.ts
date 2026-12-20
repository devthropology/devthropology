import { Hono } from "hono";
import { expect, test, vi } from "vitest";
import { encodeRepositoryId, resolveRepositoryRef } from "../../repositoryPublicId.ts";
import { registerChangesRoutes } from "./changesRoutes.ts";

test("changes checks repository access and validates filters before reading data", async () => {
  const app = new Hono();
  const list = vi.fn(async () => ({
    total: 0,
    authors: [],
    teams: [],
    rows: [],
    previousNumber: null,
    nextNumber: null,
  }));
  const detail = vi.fn(async () => null);
  const getEvidence = vi.fn(async () => null);
  let role = "admin";
  const allowed = encodeRepositoryId(17);
  const denied = encodeRepositoryId(18);
  registerChangesRoutes(app, {
    authAndAuthzMiddleware: async (c, next) => {
      if (c.req.param("repositoryId") === denied) return c.json({ error: "Forbidden" }, 403);
      c.set("user", { role });
      await next();
    },
    resolveRepositoryIdParam: (c) => resolveRepositoryRef(c.req.param("repositoryId")),
    getEvidence,
    classify: vi.fn(),
    getChangesRepository: () => ({ list, detail }),
  });
  const get = (ref: string, filters = "") =>
    app.request(
      `/api/repository/${ref}/explore/changes?startDate=2026-02-01&endDate=2026-02-28${filters}`,
    );
  expect((await get(denied)).status).toBe(403);
  expect((await get("!")).status).toBe(400);
  for (const invalid of [
    "&sort=unknown",
    "&table=unknown",
    "&purpose=classified",
    "&effect=internal",
    "&table=classification&purpose=unclassified&effect=none",
    "&page=0",
    "&direction=reverse",
    "&users=alice&teams=a",
  ]) {
    expect((await get(allowed, invalid)).status).toBe(400);
  }
  const getDetail = (ref: string, number: string) =>
    app.request(`/api/repository/${ref}/explore/changes/${number}`);
  expect((await getDetail(denied, "42")).status).toBe(403);
  expect((await getDetail(allowed, "42oops")).status).toBe(400);
  role = "demo";
  expect((await get(allowed)).status).toBe(403);
  expect((await getDetail(allowed, "42")).status).toBe(403);
  for (role of ["user", "demo"]) {
    expect((await getDetail(allowed, "42/classification")).status).toBe(403);
  }
  role = "user";
  expect(detail).not.toHaveBeenCalled();
  expect((await getDetail(allowed, "42")).status).toBe(404);
  expect(detail).toHaveBeenCalledWith(17, 42);
  const preview = (ref: string, number = "42") => getDetail(ref, number + "/evidence");
  for (role of ["user", "demo"]) expect((await preview(allowed)).status).toBe(403);
  role = "admin";
  expect((await preview(denied)).status).toBe(403);
  expect((await preview("!")).status).toBe(400);
  expect((await preview(allowed, "42oops")).status).toBe(400);
  expect(getEvidence).not.toHaveBeenCalled();
  for (role of ["admin", "superuser"]) {
    const response = await preview(allowed);
    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(getEvidence).toHaveBeenCalledWith(17, 42);
  }
  expect(getEvidence).toHaveBeenCalledTimes(2);
  const table = "&table=classification";
  expect((await get(denied, table)).status).toBe(403);
  for (role of ["user", "demo"]) expect((await get(allowed, table)).status).toBe(403);
  expect(list).not.toHaveBeenCalled();
  for (role of ["admin", "superuser"]) {
    const response = await get(allowed, table);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(list).toHaveBeenLastCalledWith(17, expect.objectContaining({ table: "classification" }));
  }
  role = "user";
  expect((await get(allowed)).status).toBe(200);
  expect(list).toHaveBeenCalledWith(
    17,
    expect.objectContaining({ sort: "merged", direction: "desc", page: 1 }),
  );
});
