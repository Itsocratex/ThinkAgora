"use client";

import { ArrowLeftIcon, ArrowRightIcon, ChatIcon } from "@/components/icons";
import { OptionCard } from "@/components/question/OptionCard";
import { QuestionCard } from "@/components/question/QuestionCard";
import { WizardBar } from "@/components/question/WizardBar";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { getSession, submitAnswer, type Session } from "@/lib/api";
import { use, useEffect, useState } from "react";
import styles from "./SesionDialogo.module.css";

const POLL_MS = 2000;
const STEPS = ["Fundamentos", "Comprobación", "Contrastar", "Consecuencias", "Resumen"];
const LETTERS = ["A", "B", "C", "D"];
const INSTRUCCION_FUNDAMENTOS =
  "Lee cada situación y elige la opción que mejor la explique. Después de responder, revisa la retroalimentación.";

export function SesionDialogo({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = use(params);
  const [session, setSession] = useState<Session | null>(null);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Consulta cada 2 s mientras la sesión está en PREPARING (contrato de Alexis)
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    async function load() {
      const next = await getSession(sessionId);
      if (cancelled) return;
      setSession(next);
      if (next.status === "PREPARING") timer = setTimeout(load, POLL_MS);
    }

    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [sessionId]);

  // Envía la última opción elegida (#71)
  async function handleSubmit() {
    if (session?.status !== "AWAITING_ANSWER" || !selectedOptionId) return;
    setSubmitting(true);
    try {
      // El contrato devuelve la sesión completa en FEEDBACK_READY
      const next = await submitAnswer(session.sessionId, session.currentQuestion.id, selectedOptionId);
      setSession(next);
    } finally {
      setSubmitting(false);
    }
  }

  if (!session || session.status === "PREPARING") return <Spinner />;

  if (session.status === "AWAITING_ANSWER" || session.status === "FEEDBACK_READY") {
    const { progress, currentQuestion } = session;
    const answered = session.status === "FEEDBACK_READY";
    // Ya respondida: se muestra la opción que quedó registrada en el backend
    const chosenId = answered ? session.answer.selectedOptionId : selectedOptionId;

    return (
      <div className={styles.dialog}>
        <div className={styles.top}>
          <WizardBar steps={STEPS} current={0} />
          <QuestionCard
            tutorLabel="Tutor socrático · Fundamentos"
            hint={INSTRUCCION_FUNDAMENTOS}
            current={progress.currentQuestion}
            total={progress.totalQuestions}
            statement={currentQuestion.statement}
          />
        </div>

        <section className={styles.answer} aria-labelledby="elige-respuesta">
          <header className={styles.answerHeader}>
            <ChatIcon className={styles.chatIcon} />
            <h3 id="elige-respuesta" className={styles.answerTitle}>Elige tu respuesta</h3>
          </header>

          <div className={styles.options}>
            {currentQuestion.options.map((option, i) => (
              <OptionCard
                key={option.id}
                letter={LETTERS[i]}
                text={option.text}
                selected={chosenId === option.id}
                onSelect={() => setSelectedOptionId(option.id)}
                disabled={answered || submitting}
              />
            ))}
          </div>

          <footer className={styles.answerActions}>
            <Button variant="secondary" disabled iconLeft={<ArrowLeftIcon />}>
              Anterior
            </Button>
            <Button
              disabled={!chosenId || answered || submitting}
              onClick={handleSubmit}
              iconRight={<ArrowRightIcon />}
            >
              Responder
            </Button>
          </footer>
        </section>
      </div>
    );
  }

  return null; // La retroalimentación y ERROR vienen en otras tareas (HU05, #75)
}