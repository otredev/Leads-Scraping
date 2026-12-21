import { handle, readJson } from "@/server/http";
import { addPayout } from "@/server/referrals";

/** Registra una comisión pagada: { amount, date?, currency?, note?, asExpense? }. */
export const POST = handle(async (request: Request, { params }: RouteContext<"/api/referrals/[id]/payouts">) => {
  const { id } = await params;
  return Response.json(await addPayout(id, await readJson(request)), { status: 201 });
});
