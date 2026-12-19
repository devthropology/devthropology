import type { LoaderFunctionArgs } from "react-router";
import { UserReviewStatsSchema } from "../../../shared/models";
import { loadActivityPage } from "../utils/contributorActivity.server";

export function loader(args: LoaderFunctionArgs) {
  return loadActivityPage(args, "reviews", UserReviewStatsSchema);
}
