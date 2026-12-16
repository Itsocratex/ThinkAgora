"use client";

import { AppShell } from "@/components/layout/AppShell";
import { Sidebar } from "@/components/layout/Sidebar";
import { TopBar } from "@/components/layout/TopBar";
import { getSubjects, getTopics, type Session, type Subject, type Topic } from "@/lib/api";
import { getSesionesLocales, sesionesParaSidebar, type SesionLocal } from "@/lib/sesiones-locales";
import { useEffect, useState, type ReactNode } from "react";

type SesionShellProps = { session: Session; pageLabel?: string; actions?: ReactNode; children: ReactNode };

// Barra lateral y migas de la sesión: cuaderno, tema y sesiones salen de la sesión real
export function SesionShell({ session, pageLabel = "Diálogo - Fundamentos", actions, children }: SesionShellProps) {
  const { subjectId, topicId, sessionId } = session;
  const [subject, setSubject] = useState<Subject | null>(null);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [sesiones, setSesiones] = useState<SesionLocal[]>([]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const [subjects, subjectTopics] = await Promise.all([getSubjects(), getTopics(subjectId)]);
      if (cancelled) return;
      setSubject(subjects.find((s) => s.id === subjectId) ?? null);
      setTopics(subjectTopics);
      setSesiones(getSesionesLocales(subjectId));
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [subjectId]);

  const cuadernoHref = `/cuaderno/${encodeURIComponent(subjectId)}`;
  const temaHref = (id: string) => `${cuadernoHref}?tema=${encodeURIComponent(id)}`;
  const topic = topics.find((t) => t.id === topicId);

  return (
    <AppShell
      fullBleed
      actions={actions}
      sidebar={
        <Sidebar
          notebook={subject?.name ?? ""}
          notebookHref={cuadernoHref}
          notebooksHref="#"
          topics={topics.map((t) => ({ id: t.id, label: t.name, href: temaHref(t.id) }))}
          selectedTopicId={topicId}
          sessions={sesionesParaSidebar(sesiones, topics)}
          selectedSessionId={sessionId}
        />
      }
      topBar={
        <TopBar
          crumbs={[
            { label: "Todos los cuadernos", href: "#" },
            { label: subject?.name ?? "", href: cuadernoHref },
            { label: topic?.name ?? "" },
            { label: pageLabel },
          ].filter((crumb) => crumb.label)}
          userName="Sebastián"
          userInitials="SM"
        />
      }
    >
      {children}
    </AppShell>
  );
}