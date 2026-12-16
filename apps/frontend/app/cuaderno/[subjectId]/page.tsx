import { Suspense } from "react";
import { CuadernoTemas } from "./CuadernoTemas";

export default function CuadernoPage({ params }: PageProps<"/cuaderno/[subjectId]">) {
  return (
    <Suspense fallback={null}>
      <CuadernoTemas params={params} />
    </Suspense>
  );
}