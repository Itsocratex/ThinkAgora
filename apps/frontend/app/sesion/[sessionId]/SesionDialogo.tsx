"use client";

import { ArrowLeftIcon, ArrowRightIcon, ChatIcon } from "@/components/icons";
import { FeedbackStatus } from "@/components/question/FeedbackStatus";
import { OptionCard } from "@/components/question/OptionCard";
import { QuestionCard } from "@/components/question/QuestionCard";
import { WizardBar } from "@/components/question/WizardBar";
import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/ErrorState";
import {
  advance,
  getQuestionReview,
  getSession,
  submitAnswer,
  type QuestionReview,
  type Session,
} from "@/lib/api";
import { useFallo } from "@/lib/use-fallo";
import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";
import { SesionCarga } from "./SesionCarga";
import cargaStyles from "./SesionCarga.module.css";
import { SesionCierre } from "./SesionCierre";
import styles from "./SesionDialogo.module.css";
import { SesionErrorPreparacion } from "./SesionErrorPreparacion";
import { SesionEscenario } from "./SesionEscenario";
import { SesionLista } from "./SesionLista";
import { SesionShell } from "./SesionShell";

const POLL_MS = 2000;
const STEPS = ["Fundamentos", "Comprobación", "Contrastar", "Consecuencias", "Resumen"];
const LETTERS = ["A", "B", "C", "D"];
const INSTRUCCION_FUNDAMENTOS =
  "Lee cada situación y elige la opción que mejor la explique. Después de responder, revisa la retroalimentación.";

// Pregunta ya superada en esta visita: su id y su número en el recorrido
type Visited = { questionId: string; number: number };
// Pregunta anterior abierta en modo revisión (solo lectura)
type Reviewing = { position: number; number: number; data: QuestionReview };

export function SesionDialogo({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = use(params);
  const router = useRouter();
  // Pasos del frontend antes de la pregunta 1: el contrato pasa directo a AWAITING_ANSWER (#69, #68)
  const [step, setStep] = useState<"lista" | "escenario" | "preguntas">("lista");
  const [session, setSession] = useState<Session | null>(null);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [visited, setVisited] = useState<Visited[]>([]);
  const [reviewing, setReviewing] = useState<Reviewing | null>(null);
  const { fallo, intentar } = useFallo();

  // Consulta cada 2 s mientras la sesión está en PREPARING (contrato de Alexis); si falla, se puede reintentar (#70)
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const titulo = "No pudimos cargar la sesión";

    async function load() {
      const next = await getSession(sessionId);
      if (cancelled) return;
      setSession(next);
      if (next.status === "PREPARING") timer = setTimeout(() => intentar(titulo, load), POLL_MS);
    }

    intentar(titulo, load);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [sessionId, intentar]);
  
  // Envía la última opción elegida (#71)
  async function handleSubmit() {
    if (session?.status !== "AWAITING_ANSWER" || !selectedOptionId) return;
    setSubmitting(true);
    await intentar("No pudimos enviar tu respuesta", async () => {
      // El contrato devuelve la sesión completa en FEEDBACK_READY
      const next = await submitAnswer(session.sessionId, session.currentQuestion.id, selectedOptionId);
      setSession(next);
    });
    setSubmitting(false);
  }

  // Pasa a la siguiente pregunta (#76)
  async function handleAdvance() {
    if (session?.status !== "FEEDBACK_READY") return;
    setSubmitting(true);
    await intentar("No pudimos pasar a la siguiente pregunta", async () => {
      const next = await advance(session.sessionId, session.currentQuestion.id);
      setVisited((prev) => [
        ...prev,
        { questionId: session.currentQuestion.id, number: session.progress.currentQuestion },
      ]);
      setSelectedOptionId(null); // la pregunta nueva empieza sin selección
      setSession(next);
    });
    setSubmitting(false);
  }

  // Abre en modo revisión la pregunta que está en `position` dentro de `visited` (HU07)
  async function openReview(position: number) {
    const target = visited[position];
    setSubmitting(true);
    await intentar("No pudimos abrir la pregunta anterior", async () => {
      const data = await getQuestionReview(sessionId, target.questionId);
      setReviewing({ position, number: target.number, data });
    });
    setSubmitting(false);
  }

  function handlePrevious() {
    const position = reviewing ? reviewing.position - 1 : visited.length - 1;
    if (position >= 0) openReview(position);
  }

  // En revisión, "Siguiente" recorre las ya respondidas hasta volver a la pregunta actual
  function handleForward() {
    if (!reviewing) return;
    if (reviewing.position + 1 < visited.length) openReview(reviewing.position + 1);
    else setReviewing(null);
  }

  // Vuelve al cuaderno con el tema de la sesión ya elegido (#69)
  function handleChangeTopic() {
    if (!session) return;
    const { subjectId, topicId } = session;
    router.push(`/cuaderno/${encodeURIComponent(subjectId)}?tema=${encodeURIComponent(topicId)}`);
  }
  // Si la sesión ni siquiera llegó, el error ocupa toda la pantalla (#70)
  if (fallo && !session) {
    return <ErrorState pagina title={fallo.title} message={fallo.message} onRetry={fallo.retry} />;
  }
  // Mientras llega la sesión no se muestra nada: la única carga es la de PREPARING (#72)
  if (!session) return null;

  const cambiarTema = (
    <Button variant="secondary" onClick={handleChangeTopic} iconLeft={<ArrowLeftIcon />}>
      Cambiar tema
    </Button>
  );
    // Con la sesión cargada, el error se muestra dentro de la sesión, con "Cambiar tema" abajo (#70)
  if (fallo) {
    return (
      <SesionShell
        session={session}
        actions={<div key="fallo" className={cargaStyles.acciones}>{cambiarTema}</div>}
      >
        <ErrorState title={fallo.title} message={fallo.message} onRetry={fallo.retry} />
      </SesionShell>
    );
  }

  // Presentación de la sesión: preparando, error y lista (#69).
  // Cada barra de botones lleva su `key` para que el difuminado se repita al cambiar de pantalla.
  if (session.status === "PREPARING") {
    return (
      <SesionShell
        session={session}
        pageLabel="Presentación de la sesión"
        actions={<div key="preparando" className={cargaStyles.acciones}>{cambiarTema}</div>}
      >
        <SesionCarga />
      </SesionShell>
    );
  }

  // Cualquier ERROR muestra el mensaje del backend con "Cambiar tema": ninguna pantalla queda en blanco (#69, #70)
  if (session.status === "ERROR") {
    return (
      <SesionShell
        session={session}
        pageLabel="Presentación de la sesión"
        actions={<div key="error" className={cargaStyles.acciones}>{cambiarTema}</div>}
      >
        <SesionErrorPreparacion message={session.error.message} />
      </SesionShell>
    );
  }

  // Lista: recién preparada y sin respuestas. Si se recarga a mitad de sesión, va directo a la pregunta
  const recienPreparada = session.status === "AWAITING_ANSWER" && session.progress.answeredQuestions === 0;

  if (recienPreparada && step === "lista") {
    return (
      <SesionShell
        session={session}
        pageLabel="Presentación de la sesión"
        actions={
          <div key="lista" className={cargaStyles.acciones}>
            {cambiarTema}
            <Button onClick={() => setStep("escenario")} iconRight={<ArrowRightIcon />}>
              Comenzar sesión
            </Button>
          </div>
        }
      >
        <SesionLista />
      </SesionShell>
    );
  }

  // Escenario: se presenta una vez, antes de la primera pregunta (#68)
  if (recienPreparada && step === "escenario") {
    return (
      <SesionShell
        session={session}
        pageLabel="Presentación de la sesión"
        actions={
          <div key="escenario" className={cargaStyles.acciones}>
            {cambiarTema}
            <Button onClick={() => setStep("preguntas")} iconRight={<ArrowRightIcon />}>
              Comenzar reflexión
            </Button>
          </div>
        }
      >
        <SesionEscenario scenario={session.scenario} />
      </SesionShell>
    );
  }

  if (session.status === "AWAITING_ANSWER" || session.status === "FEEDBACK_READY") {
    const answered = session.status === "FEEDBACK_READY";
    const question = reviewing ? reviewing.data.question : session.currentQuestion;
    const number = reviewing ? reviewing.number : session.progress.currentQuestion;

    // Opción marcada: la registrada en el backend si ya se respondió; si no, la elegida ahora
    let chosenId = selectedOptionId;
    if (answered) chosenId = session.answer.selectedOptionId;
    if (reviewing) chosenId = reviewing.data.answer.selectedOptionId;

    const locked = Boolean(reviewing) || answered || submitting;
    const canGoBack = !submitting && (reviewing ? reviewing.position > 0 : visited.length > 0);
        // Respuesta y retroalimentación a mostrar: la de la pregunta en revisión o la recién enviada
    let result = null;
    if (answered) result = { answer: session.answer, feedback: session.feedback };
    if (reviewing) result = { answer: reviewing.data.answer, feedback: reviewing.data.feedback };

    return (
      <SesionShell session={session}>
        <div className={styles.dialog}>
          <div className={styles.top}>
            <WizardBar steps={STEPS} current={0} />
            <QuestionCard
              tutorLabel="Tutor socrático · Fundamentos"
              hint={INSTRUCCION_FUNDAMENTOS}
              current={number}
              total={session.progress.totalQuestions}
              statement={question.statement}
            />
          </div>

          <section className={styles.answer} aria-label="Elige tu respuesta">
            {/* Después de responder, la retroalimentación reemplaza el encabezado (Figma) */}
            {result ? (
              <FeedbackStatus correct={result.answer.isCorrect} text={result.feedback.text} />
            ) : (
              <header className={styles.answerHeader}>
                <ChatIcon className={styles.chatIcon} />
                <h3 className={styles.answerTitle}>Elige tu respuesta</h3>
              </header>
            )}

            <div className={styles.options}>
              {question.options.map((option, i) => (
                <OptionCard
                  key={option.id}
                  letter={LETTERS[i]}
                  text={option.text}
                  selected={chosenId === option.id}
                  onSelect={() => setSelectedOptionId(option.id)}
                  disabled={locked}
                  submitted={result?.answer.selectedOptionId === option.id}
                  incorrect={result?.answer.selectedOptionId === option.id && !result.answer.isCorrect}
                />
              ))}
            </div>

            <footer className={styles.answerActions}>
              <Button variant="secondary" disabled={!canGoBack} onClick={handlePrevious} iconLeft={<ArrowLeftIcon />}>
                Anterior
              </Button>
              {reviewing || answered ? (
                <Button
                  disabled={submitting}
                  onClick={reviewing ? handleForward : handleAdvance}
                  iconRight={<ArrowRightIcon />}
                >
                  Siguiente
                </Button>
              ) : (
                <Button disabled={!chosenId || submitting} onClick={handleSubmit} iconRight={<ArrowRightIcon />}>
                  Responder
                </Button>
              )}
            </footer>
          </section>
        </div>
      </SesionShell>
    );
  }

  // Cierre de Fundamentos al responder la última pregunta
  if (session.status === "COMPLETED") {
    return (
      <SesionShell session={session}>
        <SesionCierre
          subjectId={session.subjectId}
          topicId={session.topicId}
          total={session.progress.totalQuestions}
          steps={STEPS}
        />
      </SesionShell>
    );
  }

  // Otros errores vienen en otra tarea (#75)
  return <SesionShell session={session}>{null}</SesionShell>;
}