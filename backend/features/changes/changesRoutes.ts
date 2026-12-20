import type { Context, Hono, Next } from "hono";
import { changeNumberSchema, changesQuerySchema } from "../../../shared/models/changes.ts";
import {
  confirmationSchema,
  type Classification,
} from "../../../shared/models/prClassification.ts";
import type { EvidencePreview } from "../../../shared/models/prEvidence.ts";
import { canClassifyChanges } from "../../../shared/util/changesAccess.ts";
import type { AuthUser } from "../../models/auth.ts";
import type { ChangesRepository } from "./changesRepository.ts";

type ChangesRouteDeps = {
  authAndAuthzMiddleware: (c: Context, next: Next) => Promise<Response | void>;
  resolveRepositoryIdParam: (c: Context) => number | null;
  classify: (
    repositoryId: number,
    evidence: EvidencePreview,
    revision?: string,
  ) => Promise<Classification | { error: string }>;
  getEvidence: (repositoryId: number, number: number) => Promise<EvidencePreview | null>;
  getChangesRepository: () => Pick<ChangesRepository, "list" | "detail">;
};

async function requireChangesAccess(c: Context, next: Next) {
  c.header("Cache-Control", "private, no-store");
  const user = c.get("user") as AuthUser | undefined;
  if (!user || user.role === "demo") return c.json({ error: "Access denied" }, 403);
  await next();
}

export function registerChangesRoutes(app: Hono, deps: ChangesRouteDeps) {
  app.get(
    "/api/repository/:repositoryId/explore/changes",
    deps.authAndAuthzMiddleware,
    requireChangesAccess,
    async (c: Context) => {
      const repositoryId = deps.resolveRepositoryIdParam(c);
      if (repositoryId === null) return c.json({ error: "Invalid repository ID" }, 400);
      const query = changesQuerySchema.safeParse(c.req.query());
      if (!query.success) return c.json({ error: "Invalid changes filters" }, 400);

      const user = c.get("user") as AuthUser;
      if (query.data.table === "classification" && !canClassifyChanges(user.role))
        return c.json({ error: "Admin role required" }, 403);
      return c.json(await deps.getChangesRepository().list(repositoryId, query.data));
    },
  );

  app.get(
    "/api/repository/:repositoryId/explore/changes/:number",
    deps.authAndAuthzMiddleware,
    requireChangesAccess,
    async (c) => {
      const repositoryId = deps.resolveRepositoryIdParam(c);
      const number = changeNumberSchema.safeParse(c.req.param("number"));
      if (repositoryId === null || !number.success)
        return c.json({ error: "Invalid repository or PR number" }, 400);
      const detail = await deps.getChangesRepository().detail(repositoryId, number.data);
      if (!detail) return c.json({ error: "Merged pull request not found" }, 404);
      return c.json(detail);
    },
  );

  app.on(
    ["GET", "POST"],
    "/api/repository/:repositoryId/explore/changes/:number/:view{evidence|classification}",
    deps.authAndAuthzMiddleware,
    requireChangesAccess,
    async (c: Context) => {
      const user = c.get("user") as AuthUser;
      if (!canClassifyChanges(user.role)) return c.json({ error: "Admin role required" }, 403);
      const repositoryId = deps.resolveRepositoryIdParam(c);
      const number = changeNumberSchema.safeParse(c.req.param("number"));
      if (repositoryId === null || !Number.isSafeInteger(repositoryId) || !number.success)
        return c.json({ error: "Invalid repository or PR number" }, 400);
      const preview = c.req.param("view") === "evidence";
      let revision: string | undefined;
      if (c.req.method === "POST") {
        if (preview) return c.json({ error: "Read only" }, 405);
        // Paid calls require the server-side bearer credential, not a browser cookie.
        if (
          !c.req.header("Authorization")?.startsWith("Bearer ") ||
          !c.req.header("Content-Type")?.startsWith("application/json")
        )
          return c.json({ error: "Explicit confirmation required" }, 403);
        const body = confirmationSchema.safeParse(await c.req.json().catch(() => null));
        if (!body.success) return c.json({ error: "Invalid confirmation" }, 400);
        revision = body.data.revision;
      }
      try {
        const evidence = await deps.getEvidence(repositoryId, number.data);
        if (!evidence) return c.json({ error: "Merged pull request not found" }, 404);
        if (preview) return c.json(evidence);
        const result = await deps.classify(repositoryId, evidence, revision);
        if ("error" in result) return c.json(result, 409);
        return c.json(result);
      } catch {
        // Don't forward provider, validation or local storage errors to logs.
        return c.json(
          { error: "Could not load or save the experiment. Check run history before retrying." },
          500,
        );
      }
    },
  );
}
