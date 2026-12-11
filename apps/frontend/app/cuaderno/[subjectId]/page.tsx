import { Spinner } from "@/components/ui/Spinner";
import { Suspense } from "react";
import { CuadernoTemas } from "./CuadernoTemas";

export default function CuadernoPage({ params }: PageProps<"/cuaderno/[subjectId]">) {
  return (
    <Suspense fallback={<Spinner />}>
      <CuadernoTemas params={params} />
    </Suspense>
  );
}