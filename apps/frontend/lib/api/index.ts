import * as http from "./http";
import * as mock from "./mock";

// NEXT_PUBLIC_USE_MOCKS=true → datos simulados; si no, la API real en NEXT_PUBLIC_API_URL
const api: typeof http = process.env.NEXT_PUBLIC_USE_MOCKS === "true" ? mock : http;

export const { getSubjects, getTopics, createSession, getSession, submitAnswer, advance, getQuestionReview } = api;
export { ApiError, mensajeDeError } from "./errors";
export type * from "./types";

