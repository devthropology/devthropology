import { redirect } from "react-router";
import { getAppLandingPath } from "../utils/appLanding.server";
import { requireUserSession } from "../utils/session.server";
import type { Route } from "./+types/app._index";

export async function loader({ request, url }: Route.LoaderArgs) {
  const userSession = await requireUserSession(request, url);
  throw redirect(await getAppLandingPath(request, userSession.token, url.search));
}
