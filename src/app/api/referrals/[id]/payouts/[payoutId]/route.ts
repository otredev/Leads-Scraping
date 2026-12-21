import { handle } from "@/server/http";
import { deletePayout } from "@/server/referrals";

export const DELETE = handle(async (_request: Request, { params }: RouteContext<"/api/referrals/[id]/payouts/[payoutId]">) => {
  const { id, payoutId } = await params;
  return Response.json(await deletePayout(id, payoutId));
});
