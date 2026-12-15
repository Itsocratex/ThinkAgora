import type { HttpErrorCode } from "./types";

export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: HttpErrorCode;

  constructor(statusCode: number, code: HttpErrorCode, message: string) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.code = code;
  }
}
// Texto para mostrar al usuario: el del backend si lo hay; si no, uno de conexión (#70)
export function mensajeDeError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return "Revisa tu conexión e inténtalo de nuevo.";
}