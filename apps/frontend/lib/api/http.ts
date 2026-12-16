import { ApiError } from "./errors";
import type { HttpErrorCode, PreparingResponse, QuestionReview, Session, Subject, Topic } from "./types";

// Cliente real: todas las llamadas al backend pasan por aquí (#65)

const API_URL = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");

type HttpErrorBody = { statusCode: number; code: HttpErrorCode; message: string };

async function request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  if (!API_URL) {
    throw new Error("Falta NEXT_PUBLIC_API_URL en .env.local (o usa NEXT_PUBLIC_USE_MOCKS=true).");
  }

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });

  if (!res.ok) {
    const error = (await res.json().catch(() => null)) as HttpErrorBody | null;
    throw new ApiError(
      res.status,
      error?.code ?? "INTERNAL_ERROR",
      error?.message ?? "No se pudo completar la solicitud.",
    );
  }

  return (await res.json()) as T;
}

const id = encodeURIComponent;

export async function getSubjects(): Promise<Subject[]> {
  const data = await request<{ subjects: Subject[] }>("GET", "/subjects");
  return data.subjects;
}

export async function getTopics(subjectId: string): Promise<Topic[]> {
  const data = await request<{ topics: Topic[] }>("GET", `/subjects/${id(subjectId)}/topics`);
  return data.topics;
}

export function createSession(subjectId: string, topicId: string): Promise<PreparingResponse> {
  return request("POST", "/sessions", { subjectId, topicId });
}

export function getSession(sessionId: string): Promise<Session> {
  return request("GET", `/sessions/${id(sessionId)}`);
}

export function submitAnswer(sessionId: string, questionId: string, optionId: string): Promise<Session> {
  return request("POST", `/sessions/${id(sessionId)}/answers`, { questionId, optionId });
}
export function advance(sessionId: string, questionId: string): Promise<Session> {
  return request("POST", `/sessions/${id(sessionId)}/advance`, { questionId });
}
export function getQuestionReview(sessionId: string, questionId: string): Promise<QuestionReview> {
  return request("GET", `/sessions/${id(sessionId)}/questions/${id(questionId)}`);
}