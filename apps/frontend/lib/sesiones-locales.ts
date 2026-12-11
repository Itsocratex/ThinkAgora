import type { Topic } from "@/lib/api";

// Sesiones creadas en este navegador. Provisional: el contrato no tiene un endpoint para listarlas.
export type SesionLocal = { sessionId: string; subjectId: string; topicId: string };

const KEY = "thinkagora.sesiones";

function leerTodas(): SesionLocal[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]") as SesionLocal[];
  } catch {
    return [];
  }
}

export function getSesionesLocales(subjectId: string): SesionLocal[] {
  return leerTodas().filter((s) => s.subjectId === subjectId);
}

// Una sesión por tema: la nueva reemplaza a la anterior del mismo tema
export function guardarSesionLocal(nueva: SesionLocal) {
  const resto = leerTodas().filter((s) => !(s.subjectId === nueva.subjectId && s.topicId === nueva.topicId));
  localStorage.setItem(KEY, JSON.stringify([...resto, nueva]));
}

// Entradas de la barra lateral ("Tema · En curso"), en el orden de los temas
export function sesionesParaSidebar(sesiones: SesionLocal[], topics: Topic[]) {
  return topics.flatMap((topic) => {
    const sesion = sesiones.find((s) => s.topicId === topic.id);
    return sesion
      ? [{ id: sesion.sessionId, label: `${topic.name} · En curso`, href: `/sesion/${encodeURIComponent(sesion.sessionId)}` }]
      : [];
  });
}