import { handle, readJson } from "@/server/http";
import { reorderPortfolio } from "@/server/portfolio";

/** Orden del portafolio: { ids: [...] }. */
export const PUT = handle(async (request: Request) => {
  await reorderPortfolio(await readJson(request));
  return new Response(null, { status: 204 });
});
