// Las pantallas importan solo desde aquí. Cuando exista el backend,
// la #65 cambia "./mock" por el cliente HTTP real con las mismas funciones.
export { ApiError } from "./errors";
export { createSession, getSession, submitAnswer } from "./mock";
export type * from "./types";

