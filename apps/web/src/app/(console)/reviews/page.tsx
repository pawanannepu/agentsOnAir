import { requireConsoleOrg } from "@/lib/auth-server";
import { ReviewsView } from "./reviews-view";

export default async function ReviewsPage() {
  await requireConsoleOrg();
  return <ReviewsView canLoadFromApi />;
}
