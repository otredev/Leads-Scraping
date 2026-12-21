import { handle, readJson } from "@/server/http";
import { deleteReferrer, getReferrer, updateReferrer } from "@/server/referrals";

export const GET = handle(async (_request: Request, { params }: RouteContext<"/api/referrals/[id]">) => Response.json(await getReferrer((await params).id)));

/**
 * Cambia datos o estado: { name?, email?, phone?, percent?, code?, notes?,
 * status?: "active" (aprobar) | "paused" | "rejected", regenerateToken?: true }
 */
export const PATCH = handle(async (request: Request, { params }: RouteContext<"/api/referrals/[id]">) => {
  const { id } = await params;
  return Response.json(await updateReferrer(id, await readJson(request)));
});

export const DELETE = handle(async (_request: Request, { params }: RouteContext<"/api/referrals/[id]">) => {
  await deleteReferrer((await params).id);
  return new Response(null, { status: 204 });
});
