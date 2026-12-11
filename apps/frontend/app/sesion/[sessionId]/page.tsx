import { Spinner } from "@/components/ui/Spinner";
import { Suspense } from "react";
import { SesionDialogo } from "./SesionDialogo";

export default function SesionPage({ params }: PageProps<"/sesion/[sessionId]">) {
  return (
    <Suspense fallback={<Spinner />}>
      <SesionDialogo params={params} />
    </Suspense>
  );
}