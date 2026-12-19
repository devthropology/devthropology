# Frontend guidelines

## Routes and interaction

- Keep the UI calm, dense, and readable. Reuse existing controls, tables,
  filters, dialogs, and chart configurations before adding new patterns.
- Follow React Router file conventions, including default route components.
  Repository views live under `/app/r/:repoRef/`. Use the helpers in
  `frontend/app/utils/repositoryRoutes.ts` rather than building URLs by hand.
- Preserve filters and navigation state. Distinguish loading, empty, error,
  and unauthorized states.
- Use semantic HTML and accessible primitives. Keep controls keyboard
  accessible with visible focus and accessible names. Don't rely on color alone.

## Visual conventions

- Use `font-sans` (Inter with system fallbacks). Page titles:
  `text-2xl font-semibold tracking-tight`; section titles: `text-xl font-semibold`;
  card titles: `text-lg font-semibold`.
- Body: `text-sm`; labels: `text-sm font-medium`; metadata: `text-xs text-gray-400`.
  Use `text-white` for primary text, `text-gray-400` for muted text, and
  `text-blue-400` for links and accents.
- Page: `bg-gray-900`. Primary and nested cards: `bg-white/5` (nesting
  naturally lightens the surface). Avoid more than three surface depths.
- Padding: `p-6` for primary cards, `p-5` for nested cards, `p-4` for dense
  content. Space sections with `gap-6` or `space-y-6`.
- Keep controls, charts, and tables inside their containers on narrow screens.
  Wrap or stack before adding horizontal scroll. Use `min-w-0` for split
  layout children that need to shrink.

## Charts

- Use Chart.js for trend, comparison, and composition charts. Keep charts
  responsive with subtle gridlines, muted axis labels, and readable tick steps.
- Use buffered dynamic bounds to show movement. Start at zero when comparing
  absolute magnitudes. Normalize to 100% only for composition and label it.
- Keep comparable charts on consistent scales. Label units, time periods,
  and aggregations when ambiguous. Make key values available without hovering.

## Runtime configuration

- The frontend doesn't load the root `.env`. Read server variables lazily from
  `process.env` at request time. Never put secrets in `VITE_*`: build-time
  values can reach the browser.
- Keep `frontend/wrangler.toml` compatibility date at or above `2025-04-01`
  for Cloudflare Pages `process.env` support. Workers don't set `NODE_ENV`
  at runtime; use `import.meta.env.PROD` or `DEV`.
- Production requires `SESSION_SECRET` (comma-separated for rotation).
  Cloudflare builds also require `VITE_BACKEND_API_URL`.
- Local demo login returns 404 unless the backend has `ENABLE_DEMO_LOGIN=true`,
  `DEMO_USERNAME`, and `DEMO_PASSWORD`.

## UI verification

- Use Browse MCP with the running app and signed-in session. Ask for the URL
  if unknown. Navigate to the changed flow, use the controls, and verify the
  resulting data or state. Check narrow widths and relevant empty/error states.
- For permission changes, use separate signed-in sessions when available.
  Don't change the user's account to test roles. Distinguish browser checks
  from automated role coverage when reporting results.
