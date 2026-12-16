"use client";

import { ArrowLeftIcon, ArrowRightIcon, BookIcon } from "@/components/icons";
import { AppShell } from "@/components/layout/AppShell";
import { Sidebar } from "@/components/layout/Sidebar";
import { TopBar } from "@/components/layout/TopBar";
import { TopicCard } from "@/components/notebook/TopicCard";
import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/ErrorState";
import { createSession, getSubjects, getTopics, type Subject, type Topic } from "@/lib/api";
import { getSesionesLocales, guardarSesionLocal, sesionesParaSidebar, type SesionLocal } from "@/lib/sesiones-locales";
import { useFallo } from "@/lib/use-fallo";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { use, useEffect, useState } from "react";
import styles from "./CuadernoTemas.module.css";

export function CuadernoTemas({ params }: { params: Promise<{ subjectId: string }> }) {
  const { subjectId } = use(params);
  const router = useRouter();
  const pathname = usePathname();
  // El tema elegido vive en la URL (?tema=…): tarjetas y barra lateral comparten la selección (#67)
  const temaParam = useSearchParams().get("tema");
  const [subject, setSubject] = useState<Subject | null>(null);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [creating, setCreating] = useState(false);
  const [sesiones, setSesiones] = useState<SesionLocal[]>([]);
  const { fallo, intentar } = useFallo();

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const [subjects, subjectTopics] = await Promise.all([getSubjects(), getTopics(subjectId)]);
      if (cancelled) return;
      setSubject(subjects.find((s) => s.id === subjectId) ?? null);
      setTopics(subjectTopics);
      setSesiones(getSesionesLocales(subjectId));
    }

    intentar("No pudimos cargar el cuaderno", load);
    return () => {
      cancelled = true;
    };
  }, [subjectId, intentar]);

  const topicHref = (topicId: string) => `${pathname}?tema=${encodeURIComponent(topicId)}`;
  // Un ?tema= que no existe en la lista se ignora
  const selectedTopic = topics.find((t) => t.id === temaParam);

  // La sesión se prepara con el tema elegido en ese momento (HU02)
  async function handleContinue() {
    if (!selectedTopic) return;
    setCreating(true);
    await intentar("No pudimos crear la sesión", async () => {
      const { sessionId } = await createSession(subjectId, selectedTopic.id);
      guardarSesionLocal({ sessionId, subjectId, topicId: selectedTopic.id });
      router.push(`/sesion/${sessionId}`);
    });
    setCreating(false);
  }
    if (fallo) return <ErrorState pagina title={fallo.title} message={fallo.message} onRetry={fallo.retry} />;
    if (!subject) return null;

  return (
    <AppShell
      sidebar={
        <Sidebar
          notebook={subject.name}
          notebookHref={pathname}
          sessions={sesionesParaSidebar(sesiones, topics)}
          selectedTopicId={selectedTopic?.id}
          topics={topics.map((t) => ({ id: t.id, label: t.name, href: topicHref(t.id) }))}
        />
      }
      topBar={
        <TopBar
          crumbs={[{ label: "Todos los cuadernos", href: "#" }, { label: `Cuaderno de ${subject.name}` }]}
          userName="Sebastián"
          userInitials="SM"
        />
      }
      actions={
        <>
          {/* Sin destino hasta que exista la lista de cuadernos (HU01) */}
          <Button variant="secondary" disabled iconLeft={<ArrowLeftIcon />}>
            Abrir cuaderno
          </Button>
          <Button disabled={!selectedTopic || creating} onClick={handleContinue} iconRight={<ArrowRightIcon />}>
            Continuar
          </Button>
        </>
      }
    >
      <div className={styles.page}>
        <header className={styles.header}>
          <span className={styles.headerIcon} aria-hidden="true">
            <BookIcon width={22} height={28} />
          </span>
          <div>
            <h1 className={styles.title}>{subject.name}</h1>
            <p className={styles.subtitle}>Elige un tema</p>
          </div>
        </header>

        <ul className={styles.topics} aria-label={`Temas de ${subject.name}`}>
          {topics.map((topic) => (
            <li key={topic.id}>
              <TopicCard
                name={topic.name}
                description={topic.description}
                selected={topic.id === selectedTopic?.id}
                onSelect={() => router.replace(topicHref(topic.id), { scroll: false })}
              />
            </li>
          ))}
        </ul>
      </div>
    </AppShell>
  );
}