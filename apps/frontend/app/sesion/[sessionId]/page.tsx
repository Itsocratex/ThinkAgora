import { AppShell } from "@/components/layout/AppShell";
import { Sidebar } from "@/components/layout/Sidebar";
import { TopBar } from "@/components/layout/TopBar";
import { Spinner } from "@/components/ui/Spinner";
import { Suspense } from "react";
import { SesionDialogo } from "./SesionDialogo";

const topics = [
  { id: "variables", label: "Variables", href: "#" },
  { id: "condicionales", label: "Condicionales", href: "#" },
  { id: "bucles", label: "Bucles", href: "#" },
];

export default function SesionPage({ params }: PageProps<"/sesion/[sessionId]">) {
  return (
    <AppShell
      fullBleed
      sidebar={<Sidebar notebook="Programación" notebooksHref="#" selectedTopicId="variables" topics={topics} />}
      topBar={
        <TopBar
          crumbs={[
            { label: "Todos los cuadernos", href: "#" },
            { label: "Programación", href: "#" },
            { label: "Variables" },
            { label: "Diálogo - Fundamentos" },
          ]}
          userName="Sebastián"
          userInitials="SM"
        />
      }
    >
      <Suspense fallback={<Spinner />}>
        <SesionDialogo params={params} />
      </Suspense>
    </AppShell>
  );
}