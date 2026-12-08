"use client";

import { OptionCard } from "@/components/question/OptionCard";
import { useState } from "react";

// Textos del frame "Selección · Fundamentos 1/6" de Figma
const opciones = [
  { id: "a", letra: "A", texto: "Es un espacio con nombre donde el programa guarda un dato que puede consultar y actualizar." },
  { id: "b", letra: "B", texto: "Es una operación matemática que calcula el resultado final automáticamente." },
  { id: "c", letra: "C", texto: "Es un texto fijo que aparece impreso en la pantalla durante todo el programa." },
  { id: "d", letra: "D", texto: "Es una regla que impide cambiar el número una vez escrito." },
];

export function VitrinaOpciones() {
  const [seleccionada, setSeleccionada] = useState<string | null>(null);

  return (
    // Simula la "Section answer" de Figma: fondo arena
    <div
      style={{
        background: "var(--sand-200)",
        padding: "12px 16px",
        border: "0.667px solid rgba(31, 78, 140, 0.2)",
        display: "grid",
        gridTemplateColumns: "1fr 1fr",
        gap: 14,
      }}
    >
      {opciones.map((op) => (
        <OptionCard
          key={op.id}
          letter={op.letra}
          text={op.texto}
          selected={seleccionada === op.id}
          onSelect={() => setSeleccionada(op.id)}
        />
      ))}
    </div>
  );
}