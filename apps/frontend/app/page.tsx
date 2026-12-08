import { ArrowLeftIcon, ArrowRightIcon } from "@/components/icons";
import { AppShell } from "@/components/layout/AppShell";
import { Sidebar } from "@/components/layout/Sidebar";
import { TopBar } from "@/components/layout/TopBar";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Spinner } from "@/components/ui/Spinner";
import { VitrinaOpciones } from "./VitrinaOpciones";

// Vitrina temporal de componentes para revisar contra Figma. Se reemplaza por la pantalla real.
export default function Home() {
  const row = { display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" } as const;
  const section = { display: "grid", gap: 12 } as const;

return (
  <AppShell
    sidebar={
  <Sidebar
    notebook="Programación"
    notebooksHref="#"
    selectedTopicId="variables"
    topics={[
      { id: "variables", label: "Variables", href: "#" },
      { id: "condicionales", label: "Condicionales", href: "#" },
      { id: "bucles", label: "Bucles", href: "#" },
    ]}
  />
}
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
    actions={<><Button variant="secondary" iconLeft={<ArrowLeftIcon />} disabled>Anterior</Button><Button iconRight={<ArrowRightIcon />}>Siguiente</Button></>}
  >
    <div style={{ display: "grid", gap: 40 }}>
            <section style={section}>
        <h2>Button</h2>
        <div style={row}>
          <Button>Siguiente</Button>
          <Button disabled>Siguiente</Button>
          <Button variant="secondary">Anterior</Button>
          <Button variant="secondary" disabled>Anterior</Button>
        </div>
      </section>

      <section style={section}>
        <h2>Card / SelectableCard</h2>
        <Card>Card simple</Card>
        <VitrinaOpciones />
      </section>

      <section style={section}>
        <h2>Spinner</h2>
        <div style={row}>
          <Spinner />
          <Spinner size={50} />
        </div>
      </section>

      <section style={section}>
        <h2>Breadcrumbs</h2>
        <Breadcrumbs
          items={[
            { label: "Cuadernos", href: "#" },
            { label: "Fundamentos" },
            { label: "Sesión actual" },
          ]}
        />
      </section>
    </div>
  </AppShell>
);
}