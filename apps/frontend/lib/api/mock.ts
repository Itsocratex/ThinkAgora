import { ApiError } from "./errors";
import type { Answer, Feedback, PreparingResponse, Question, Session, Subject, Topic } from "./types";

// Datos simulados mientras el backend no expone /sessions (#65)

const PREPARING_MS = 3000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type MockState = { createdAt: number; answer: Answer | null; feedback: Feedback | null };
const sessions = new Map<string, MockState>();

const scenario = {
  title: "El marcador del partido",
  description: "Eres el encargado de registrar los puntos durante un partido de básquet.",
};

const question: Question = {
  id: "q_01",
  statement:
    "Imagina que anotas el marcador de un partido en una pizarra bajo el título «Puntos». ¿Qué papel cumple ese espacio con nombre cuando lo llevamos a un programa?",
  options: [
    { id: "opt_01", text: "Es un espacio con nombre donde el programa guarda un dato que puede consultar y actualizar." },
    { id: "opt_02", text: "Es una operación matemática que calcula el resultado final automáticamente." },
    { id: "opt_03", text: "Es un texto fijo que aparece impreso en la pantalla durante todo el programa." },
    { id: "opt_04", text: "Es una regla que impide cambiar el número una vez escrito." },
  ],
};

const CORRECT_OPTION = "opt_01";
const subjects: Subject[] = [{ id: "sub_01", name: "Programación" }];

const topicsBySubject: Record<string, Topic[]> = {
  sub_01: [{ id: "topic_01", name: "Variables" }],
};

const feedbackByOption: Record<string, Feedback> = {
  opt_01: { type: "CONFIRMATION", text: "Elegiste la opción que describe con mayor precisión el concepto." },
  opt_02: { type: "SOCRATIC", text: "Si solo fuera una operación, ¿dónde quedaría guardado el marcador mientras avanza el partido?" },
  opt_03: { type: "SOCRATIC", text: "Si el marcador fuera un texto fijo, ¿qué pasaría cuando un equipo anote otra canasta?" },
  opt_04: {
    type: "FALLBACK",
    text: "Tu elección no es correcta. Revisa qué pide la pregunta y considera cuál de las alternativas representa mejor el concepto estudiado.",
  },
};

function stateOf(sessionId: string): MockState {
  let state = sessions.get(sessionId);
  // Si se abre la URL directo (sin createSession), la preparación arranca ahora
  if (!state) {
    state = { createdAt: Date.now(), answer: null, feedback: null };
    sessions.set(sessionId, state);
  }
  return state;
}

function buildSession(sessionId: string): Session {
  const state = stateOf(sessionId);
  const base = { sessionId, subjectId: "sub_01", topicId: "topic_01", phase: "FUNDAMENTALS" as const };

  if (Date.now() - state.createdAt < PREPARING_MS) {
    return { ...base, status: "PREPARING", scenario: null, progress: null, currentQuestion: null, answer: null, feedback: null, error: null };
  }

  if (state.answer && state.feedback) {
    return {
      ...base,
      status: "FEEDBACK_READY",
      scenario,
      progress: { currentQuestion: 1, answeredQuestions: 1, totalQuestions: 6 },
      currentQuestion: question,
      answer: state.answer,
      feedback: state.feedback,
      error: null,
    };
  }

  return {
    ...base,
    status: "AWAITING_ANSWER",
    scenario,
    progress: { currentQuestion: 1, answeredQuestions: 0, totalQuestions: 6 },
    currentQuestion: question,
    answer: null,
    feedback: null,
    error: null,
  };
}

export async function createSession(subjectId: string, topicId: string): Promise<PreparingResponse> {
  await wait(300);
  void subjectId;
  void topicId;
  const sessionId = `ses_${Date.now()}`;
  sessions.set(sessionId, { createdAt: Date.now(), answer: null, feedback: null });
  return { sessionId, status: "PREPARING" };
}

export async function getSession(sessionId: string): Promise<Session> {
  await wait(300);
  return buildSession(sessionId);
}

export async function submitAnswer(sessionId: string, questionId: string, optionId: string): Promise<Session> {
  await wait(300);
  const current = buildSession(sessionId);

  if (current.status === "FEEDBACK_READY") {
    throw new ApiError(409, "ANSWER_ALREADY_REGISTERED", "Esta pregunta ya fue respondida.");
  }
  if (current.status !== "AWAITING_ANSWER" || current.currentQuestion.id !== questionId) {
    throw new ApiError(409, "INVALID_SESSION_STATE", "La operación no está permitida para la sesión en su estado actual.");
  }
  const feedback = feedbackByOption[optionId];
  if (!feedback) {
    throw new ApiError(400, "INVALID_REQUEST", "La solicitud contiene datos inválidos.");
  }

  const state = stateOf(sessionId);
  state.answer = { questionId, selectedOptionId: optionId, isCorrect: optionId === CORRECT_OPTION };
  state.feedback = feedback;
  return buildSession(sessionId);
}

export async function getSubjects(): Promise<Subject[]> {
  await wait(300);
  return subjects;
}

export async function getTopics(subjectId: string): Promise<Topic[]> {
  await wait(300);
  const topics = topicsBySubject[subjectId];
  if (!topics) {
    throw new ApiError(404, "RESOURCE_NOT_FOUND", "El recurso solicitado no está disponible.");
  }
  return topics;
}