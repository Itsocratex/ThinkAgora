import { ArrowLeftIcon, ArrowRightIcon, LogoColumnIcon } from "@/components/icons";
import { AppShell } from "@/components/layout/AppShell";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Button } from "@/components/ui/Button";
import { Card, SelectableCard } from "@/components/ui/Card";
import { Spinner } from "@/components/ui/Spinner";

// Vitrina temporal de componentes para revisar contra Figma. Se reemplaza por la pantalla real.
export default function Home() {
  const row = { display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" } as const;
  const section = { display: "grid", gap: 12 } as const;

return (
  <AppShell
    sidebar={<span style={{ display: "flex", gap: 12, alignItems: "center", color: "var(--accent)" }}><LogoColumnIcon /> <strong style={{ color: "var(--text-primary)", fontSize: 24 }}>ThinkAgora</strong></span>}
    topBar={<Breadcrumbs items={[{ label: "Todos los cuadernos", href: "#" }, { label: "Variables" }, { label: "Diálogo - Fundamentos" }]} />}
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
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
          <SelectableCard>Opción normal</SelectableCard>
          <SelectableCard selected>Opción seleccionada (estilo pendiente)</SelectableCard>
        </div>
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