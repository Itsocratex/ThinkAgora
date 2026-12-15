import { ApiError } from "./errors";
import type { Answer, Feedback, PreparingResponse, Question, QuestionReview, Session, Subject, Topic } from "./types";

// Datos simulados mientras el backend no expone /sessions (#65).
// Solo trae 2 de las 6 preguntas de Fundamentos (#76).

const PREPARING_MS = 3000;
const TOTAL_QUESTIONS = 6;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type MockState = {
  subjectId: string;
  topicId: string;
  createdAt: number;
  index: number; // posición de la pregunta activa en `questions`
  completed: boolean;
  answer: Answer | null;
  feedback: Feedback | null;
  registered: Record<string, { answer: Answer; feedback: Feedback }>; // respondidas, para revisarlas
  falloEnvio: boolean; // para probar el error de envío (#70)

};
const sessions = new Map<string, MockState>();

const newState = (subjectId = "sub_01", topicId = "topic_01"): MockState => ({
  subjectId,
  topicId,
  createdAt: Date.now(),
  index: 0,
  completed: false,
  answer: null,
  feedback: null,
  registered: {},
  falloEnvio: false,
});

const scenario = {
  title: "El marcador del partido",
  description: "Eres el encargado de registrar los puntos durante un partido de básquet.",
};

const CONFIRMATION: Feedback = { type: "CONFIRMATION", text: "Elegiste la opción que describe con mayor precisión el concepto." };
const FALLBACK: Feedback = {
  type: "FALLBACK",
  text: "Tu elección no es correcta. Revisa qué pide la pregunta y considera cuál de las alternativas representa mejor el concepto estudiado.",
};

type MockQuestion = { question: Question; correctOptionId: string; feedbackByOption: Record<string, Feedback> };

const questions: MockQuestion[] = [
  {
    question: {
      id: "q_01",
      statement:
        "Imagina que anotas el marcador de un partido en una pizarra bajo el título «Puntos». ¿Qué papel cumple ese espacio con nombre cuando lo llevamos a un programa?",
      options: [
        { id: "opt_01", text: "Es un espacio con nombre donde el programa guarda un dato que puede consultar y actualizar." },
        { id: "opt_02", text: "Es una operación matemática que calcula el resultado final automáticamente." },
        { id: "opt_03", text: "Es un texto fijo que aparece impreso en la pantalla durante todo el programa." },
        { id: "opt_04", text: "Es una regla que impide cambiar el número una vez escrito." },
      ],
    },
    correctOptionId: "opt_01",
    feedbackByOption: {
      opt_01: CONFIRMATION,
      opt_02: { type: "SOCRATIC", text: "Si solo fuera una operación, ¿dónde quedaría guardado el marcador mientras avanza el partido?" },
      opt_03: { type: "SOCRATIC", text: "Si el marcador fuera un texto fijo, ¿qué pasaría cuando un equipo anote otra canasta?" },
      opt_04: FALLBACK,
    },
  },
  {
    // Ejemplo de POST /advance en el contrato
    question: {
      id: "q_02",
      statement: "¿Con qué valor inicial registrarías los goles antes del partido?",
      options: [
        { id: "opt_01", text: "1" },
        { id: "opt_02", text: "0" },
        { id: "opt_03", text: "10" },
        { id: "opt_04", text: "−1" },
      ],
    },
    correctOptionId: "opt_02",
    feedbackByOption: { opt_01: FALLBACK, opt_02: CONFIRMATION, opt_03: FALLBACK, opt_04: FALLBACK },
  },
];

const subjects: Subject[] = [{ id: "sub_01", name: "Programación" }];

// Temas del frame "Elegir tema" de Figma (el contenido de la sesión es solo de Variables)
const topicsBySubject: Record<string, Topic[]> = {
  sub_01: [
    { id: "topic_01", name: "Variables", description: "¿Cómo guarda y actualiza un programa un dato que cambia mientras se ejecuta?" },
    { id: "topic_02", name: "Condicionales", description: "¿Cómo decide un programa qué camino tomar según una condición lógica?" },
    { id: "topic_03", name: "Bucles e interacción", description: "¿Cómo repite un programa un bloque de instrucciones sin duplicar código?" },
    { id: "topic_04", name: "Funciones y parámetros", description: "¿Cómo organizamos instrucciones reutilizables que reciben datos y devuelven un resultado?" },
  ],
};

function stateOf(sessionId: string): MockState {
  let state = sessions.get(sessionId);
  // Si se abre la URL directo (sin createSession), la preparación arranca ahora
  if (!state) {
    state = newState();
    sessions.set(sessionId, state);
  }
  return state;
}

function buildSession(sessionId: string): Session {
  const state = stateOf(sessionId);
  const base = { sessionId, subjectId: state.subjectId, topicId: state.topicId, phase: "FUNDAMENTALS" as const };

  if (Date.now() - state.createdAt < PREPARING_MS) {
    return { ...base, status: "PREPARING", scenario: null, progress: null, currentQuestion: null, answer: null, feedback: null, error: null };
  }
    // Solo en el mock: "Funciones y parámetros" falla al preparar, para probar el estado de error (#69).
  // Usa el ejemplo failedRetryable del contrato.
  if (state.topicId === "topic_04") {
    return {
      ...base,
      status: "ERROR",
      scenario: null,
      progress: null,
      currentQuestion: null,
      answer: null,
      feedback: null,
      error: {
        code: "LEARNING_PATH_GENERATION_FAILED",
        message: "No fue posible preparar la sesión.",
        retryable: true,
        operation: "GENERATE_LEARNING_PATH",
      },
    };
  }
    // Solo en el mock: "Condicionales" queda en ERROR sin operación (fallo interno del backend), para probar #70
  if (state.topicId === "topic_02") {
    return {
      ...base,
      status: "ERROR",
      scenario: null,
      progress: null,
      currentQuestion: null,
      answer: null,
      feedback: null,
      error: {
        code: "INTERNAL_ERROR",
        message: "Ocurrió un error interno inesperado.",
        retryable: false,
        operation: null,
      },
    };
  }

  if (state.completed) {
    return {
      ...base,
      status: "COMPLETED",
      scenario,
      progress: { currentQuestion: null, answeredQuestions: state.index + 1, totalQuestions: TOTAL_QUESTIONS },
      currentQuestion: null,
      answer: null,
      feedback: null,
      error: null,
    };
  }

  const currentQuestion = questions[state.index].question;
  const number = state.index + 1;

  if (state.answer && state.feedback) {
    return {
      ...base,
      status: "FEEDBACK_READY",
      scenario,
      progress: { currentQuestion: number, answeredQuestions: number, totalQuestions: TOTAL_QUESTIONS },
      currentQuestion,
      answer: state.answer,
      feedback: state.feedback,
      error: null,
    };
  }

  return {
    ...base,
    status: "AWAITING_ANSWER",
    scenario,
    progress: { currentQuestion: number, answeredQuestions: state.index, totalQuestions: TOTAL_QUESTIONS },
    currentQuestion,
    answer: null,
    feedback: null,
    error: null,
  };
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

export async function createSession(subjectId: string, topicId: string): Promise<PreparingResponse> {
  await wait(300);
  const sessionId = `ses_${Date.now()}`;
  sessions.set(sessionId, newState(subjectId, topicId));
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

  const state = stateOf(sessionId);
    // Solo en el mock: en "Bucles e interacción" el primer envío falla, para probar el reintento (#70)
  if (state.topicId === "topic_03" && !state.falloEnvio) {
    state.falloEnvio = true;
    throw new ApiError(500, "INTERNAL_ERROR", "Ocurrió un error interno inesperado.");
  }
  const { correctOptionId, feedbackByOption } = questions[state.index];
  const feedback = feedbackByOption[optionId];
  if (!feedback) {
    throw new ApiError(400, "INVALID_REQUEST", "La solicitud contiene datos inválidos.");
  }

  state.answer = { questionId, selectedOptionId: optionId, isCorrect: optionId === correctOptionId };
  state.feedback = feedback;
  state.registered[questionId] = { answer: state.answer, feedback };
  return buildSession(sessionId);
}

export async function advance(sessionId: string, questionId: string): Promise<Session> {
  await wait(300);
  const current = buildSession(sessionId);

  if (current.status !== "FEEDBACK_READY" || current.currentQuestion.id !== questionId) {
    throw new ApiError(409, "INVALID_SESSION_STATE", "La operación no está permitida para la sesión en su estado actual.");
  }

  const state = stateOf(sessionId);
  state.answer = null;
  state.feedback = null;
  // El mock solo tiene 2 preguntas: después de la última, la sesión termina
  if (state.index + 1 < questions.length) state.index += 1;
  else state.completed = true;
  return buildSession(sessionId);
}

export async function getQuestionReview(sessionId: string, questionId: string): Promise<QuestionReview> {
  await wait(300);
  const registered = stateOf(sessionId).registered[questionId];
  const mockQuestion = questions.find((q) => q.question.id === questionId);
  if (!registered || !mockQuestion) {
    throw new ApiError(404, "RESOURCE_NOT_FOUND", "El recurso solicitado no está disponible.");
  }
  return { question: mockQuestion.question, ...registered };
}
