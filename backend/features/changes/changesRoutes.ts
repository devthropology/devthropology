import type { Context, Hono, Next } from "hono";
import { changeNumberSchema, changesQuerySchema } from "../../../shared/models/changes.ts";
import type { ChangesRepository } from "./changesRepository.ts";

type ChangesRouteDeps = {
  authAndAuthzMiddleware: (c: Context, next: Next) => Promise<Response | void>;
  resolveRepositoryIdParam: (c: Context) => number | null;
  getChangesRepository: () => Pick<ChangesRepository, "list" | "detail">;
};

export function registerChangesRoutes(app: Hono, deps: ChangesRouteDeps) {
  app.get(
    "/api/repository/:repositoryId/explore/changes",
    deps.authAndAuthzMiddleware,
    async (c) => {
      const repositoryId = deps.resolveRepositoryIdParam(c);
      if (repositoryId === null) return c.json({ error: "Invalid repository ID" }, 400);
      const query = changesQuerySchema.safeParse(c.req.query());
      if (!query.success) return c.json({ error: "Invalid changes filters" }, 400);

      return c.json(await deps.getChangesRepository().list(repositoryId, query.data));
    },
  );

  app.get(
    "/api/repository/:repositoryId/explore/changes/:number",
    deps.authAndAuthzMiddleware,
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
}
