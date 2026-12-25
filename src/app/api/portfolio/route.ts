import { connection } from "next/server";
import { handle, readJson } from "@/server/http";
import { createPortfolioItem, listPortfolio } from "@/server/portfolio";

/** Proyectos del portafolio de tu web (la primera vez, se traen de ella). */
export const GET = handle(async () => {
  await connection();
  return Response.json(await listPortfolio());
});

/** Crea un proyecto (ver PortfolioProject; imageData: "data:image/…"). */
export const POST = handle(async (request: Request) => Response.json(await createPortfolioItem(await readJson(request)), { status: 201 }));
