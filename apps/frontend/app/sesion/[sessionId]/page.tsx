import { Suspense } from "react";
import { SesionDialogo } from "./SesionDialogo";

export default function SesionPage({ params }: PageProps<"/sesion/[sessionId]">) {
  return (
    <Suspense fallback={null}>
      <SesionDialogo params={params} />
    </Suspense>
  );
}