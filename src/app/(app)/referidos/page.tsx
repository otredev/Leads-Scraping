import { Suspense } from "react";
import { Referrals } from "@/components/pages/Referrals";

export const metadata = { title: "Referidos" };

export default function Page() {
  // La ficha abierta se lee de la dirección (?id=), y useSearchParams necesita Suspense.
  return (
    <Suspense>
      <Referrals />
    </Suspense>
  );
}
