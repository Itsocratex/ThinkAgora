import { ArrowRightIcon, CheckIcon } from "@/components/icons";
import { WizardBar } from "@/components/question/WizardBar";
import { Button } from "@/components/ui/Button";
import { getTopics, type Topic } from "@/lib/api";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import styles from "./SesionCierre.module.css";

type SesionCierreProps = {
  subjectId: string;
  topicId: string;
  total: number;
  steps: string[];
};

// Cierre de Fundamentos cuando la sesión llega a COMPLETED (Figma: Cierre de prueba de 6 preguntas)
export function SesionCierre({ subjectId, topicId, total, steps }: SesionCierreProps) {
  const router = useRouter();
  const [topic, setTopic] = useState<Topic | null>(null);

  useEffect(() => {
    let cancelled = false;
    getTopics(subjectId).then((topics) => {
      if (!cancelled) setTopic(topics.find((t) => t.id === topicId) ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [subjectId, topicId]);

  return (
    <div className={styles.page}>
      <WizardBar steps={steps} current={0} />

      <section className={styles.card} aria-labelledby="cierre-titulo">
        <p className={styles.badge}>
          <CheckIcon aria-hidden="true" />
          Fundamentos completados
        </p>
        <h1 id="cierre-titulo" className={styles.title}>Terminaste las {total} preguntas</h1>
        <p className={styles.text}>
          Finalizaste el recorrido de Fundamentos{topic ? ` sobre ${topic.name.toLowerCase()}` : ""}. Puedes volver a tus cuadernos.
        </p>
        {/* Por ahora vuelve al cuaderno actual: la lista de cuadernos aún no existe */}
        <footer className={styles.footer}>
          <Button
            onClick={() => router.push(`/cuaderno/${encodeURIComponent(subjectId)}`)}
            iconRight={<ArrowRightIcon />}
          >
            Volver a mis cuadernos
          </Button>
        </footer>
      </section>
    </div>
  );
}