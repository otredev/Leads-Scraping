import { handle, readJson } from "@/server/http";
import { saveReferralSettings } from "@/server/referrals";

/** { defaultPercent?, siteUrl?, terms? } */
export const PUT = handle(async (request: Request) => Response.json(await saveReferralSettings(await readJson(request))));
