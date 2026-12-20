import { z } from "zod";

export const prBackfillFilters = z.object({
  since: z.iso.date().optional(),
  author: z.string().trim().min(1).max(255).optional(),
});

export const prBackfillOptions = prBackfillFilters.extend({
  count: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().min(1).max(5000)),
});

export type PrBackfillOptions = z.infer<typeof prBackfillOptions>;

export const prBackfillPreview = z.array(
  z.object({
    author: z.string(),
    total: z.int().nonnegative(),
    remaining: z.int().nonnegative(),
  }),
);
