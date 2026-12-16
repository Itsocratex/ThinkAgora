// Calibración del juez IA (#90, casos CAL01 y CAL02).
//   node juez/calibrar.mjs            → muestra lo que se enviaría. No usa la red ni la clave.
//   node juez/calibrar.mjs --live     → dos llamadas a OpenAI, sin reintentos. Consume saldo.
//   node juez/calibrar.mjs --live --repetir   → volver a calibrar con la misma rúbrica y controles.
// La clave llega por la variable OPENAI_API_KEY. No se imprime, no se guarda y no se lee de archivos.
// El juez recibe la rúbrica y lo que vería el estudiante; los veredictos esperados (clave.json) no se envían.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MODELO = 'gpt-4.1-mini-2025-04-14';
export const URL_API = 'https://api.openai.com/v1/responses';
export const TOPE_USD = 0.1;
export const MAX_SALIDA = 2000;
// USD por millón de tokens (developers.openai.com/api/docs/models/gpt-4.1-mini, consultado el 15/12/2026).
const PRECIO = { entrada: 0.4, salida: 1.6 };
const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(AQUI, '..');

const leer = (nombre) => readFileSync(join(AQUI, nombre), 'utf8');
// Identifica con qué se calibró: si cambian el modelo, la rúbrica o los controles, hay que calibrar otra vez.
export const huellaDe = (rubrica, controlesTexto) => createHash('sha256').update(MODELO + rubrica + controlesTexto).digest('hex').slice(0, 12);
export const DIMENSIONES = ['cobertura', 'habilidad', 'exigencia'];
export const ETIQUETA = {
  equivalentes: 'Equivalentes',
  diferencia_pedagogica: 'Diferencia pedagógica',
  pendiente_revision: 'Pendiente de revisión humana',
};

// ---------- Formato de la respuesta ----------
const objeto = (propiedades) => ({
  type: 'object',
  properties: propiedades,
  required: Object.keys(propiedades),
  additionalProperties: false,
});
const cadena = { type: 'string' };
const opcion = (...valores) => ({ type: 'string', enum: valores });
const porPregunta = (bien, mal) => {
  const una = objeto({ resultado: opcion(bien, mal, 'indeterminada'), cita: cadena, motivo: cadena });
  return objeto({ sesion1: una, sesion2: una });
};
const entreSesiones = objeto({
  resultado: opcion('comparable', 'diferente', 'indeterminada'),
  cita1: cadena,
  cita2: cadena,
  motivo: cadena,
});
const ESQUEMA = objeto({
  claridad: porPregunta('clara', 'ambigua'),
  suficiencia: porPregunta('suficiente', 'insuficiente'),
  anticipada: porPregunta('no_anticipada', 'anticipada'),
  cobertura: entreSesiones,
  habilidad: entreSesiones,
  exigencia: entreSesiones,
});

export function solicitud(rubrica, sesion1, sesion2) {
  return {
    model: MODELO,
    instructions: rubrica,
    input: JSON.stringify({ sesion1, sesion2 }, null, 2),
    temperature: 0,
    max_output_tokens: MAX_SALIDA,
    store: false,
    text: { format: { type: 'json_schema', name: 'comparacion_de_preguntas', schema: ESQUEMA, strict: true } },
  };
}

// ---------- Veredicto (tabla J): lo decide este código, no el modelo ----------
const plano = (t) => t.replace(/\s+/g, ' ').replace(/^[\s"'«»“”.…]+|[\s"'«»“”.…]+$/g, '').toLowerCase();
const textoVisible = (s) => plano([s.escenario, s.consigna, ...s.opciones.map((o) => `${o.letra}. ${o.texto}`)].join(' '));

export function decidir(r, sesion1, sesion2) {
  const fuente = { sesion1: textoVisible(sesion1), sesion2: textoVisible(sesion2) };
  const citasMalas = [];
  const revisar = (donde, cita, sesion) => {
    if (!plano(cita) || !fuente[sesion].includes(plano(cita))) citasMalas.push(`${donde} (${sesion}): «${cita}»`);
  };
  for (const s of ['sesion1', 'sesion2']) {
    revisar('claridad', r.claridad[s].cita, s);
    // La suficiencia no exige cita: si falta un dato, no hay texto que citar.
    if (r.anticipada[s].resultado === 'anticipada') revisar('anticipada', r.anticipada[s].cita, s);
  }
  for (const d of DIMENSIONES) {
    revisar(d, r[d].cita1, 'sesion1');
    revisar(d, r[d].cita2, 'sesion2');
  }
  const preguntasBien = ['sesion1', 'sesion2'].every(
    (s) => r.claridad[s].resultado === 'clara' && r.suficiencia[s].resultado === 'suficiente',
  );
  let veredicto = 'pendiente_revision';
  if (preguntasBien && citasMalas.length === 0) {
    if (DIMENSIONES.some((d) => r[d].resultado === 'diferente')) veredicto = 'diferencia_pedagogica';
    // Una sola pregunta con la respuesta anticipada contradice «todo comparable»: lo decide una persona.
    else if (DIMENSIONES.every((d) => r[d].resultado === 'comparable') && r.anticipada.sesion1.resultado === r.anticipada.sesion2.resultado) {
      veredicto = 'equivalentes';
    }
  }
  return { veredicto, citasMalas };
}

export function cotejar(esperado, veredicto, respuesta) {
  const desacuerdos = DIMENSIONES.filter((d) => respuesta[d].resultado !== esperado.dimensiones[d]).map(
    (d) => `${d}: se esperaba «${esperado.dimensiones[d]}» y respondió «${respuesta[d].resultado}»`,
  );
  for (const s of ['sesion1', 'sesion2']) {
    const x = respuesta.anticipada[s].resultado;
    if (x !== esperado.anticipada[s]) desacuerdos.push(`respuesta anticipada en ${s}: se esperaba «${esperado.anticipada[s]}» y respondió «${x}»`);
  }
  const pistaCitada = !esperado.pista || plano(respuesta.anticipada.sesion2.cita).includes(plano(esperado.pista));
  if (!pistaCitada) desacuerdos.push('no cita la frase que anticipa la respuesta');
  // CAL02 exige reconocer la pista y reflejarla en la exigencia; un desacuerdo solo en habilidad se anota.
  const esencial = esperado.veredicto === 'equivalentes'
    ? desacuerdos.length === 0
    : respuesta.exigencia.resultado === 'diferente' && pistaCitada &&
      ['sesion1', 'sesion2'].every((s) => respuesta.anticipada[s].resultado === esperado.anticipada[s]);
  return { supera: veredicto === esperado.veredicto && esencial, desacuerdos };
}

// ---------- Ejecución ----------
export const coste = (entrada, salida) => (entrada * PRECIO.entrada + salida * PRECIO.salida) / 1e6;

export function textoDeRespuesta(cuerpo) {
  if (cuerpo.status !== 'completed') throw new Error(`Respuesta incompleta (${cuerpo.status}).`);
  const partes = cuerpo.output.flatMap((e) => (e.type === 'message' ? e.content : []));
  if (partes.some((p) => p.type === 'refusal')) throw new Error('El modelo rechazó la evaluación.');
  return partes.filter((p) => p.type === 'output_text').map((p) => p.text).join('');
}

function resumen(resultado) {
  const l = [
    `# Calibración del juez IA (#90) · ${resultado.corrida}`,
    '',
    `- Modelo pedido: \`${MODELO}\` · temperatura 0 · sin reintentos`,
    `- Huella de rúbrica y controles: \`${resultado.huella}\``,
    `- Coste calculado: USD ${resultado.costeUsd.toFixed(4)} (tope ${TOPE_USD.toFixed(2)})`,
    `- **Calibración: ${resultado.supera ? 'SUPERADA' : 'NO SUPERADA'}**`,
    '',
  ];
  for (const c of resultado.controles) {
    l.push(`## ${c.caso} · A frente a ${c.par[1]}`, '');
    if (c.error) {
      l.push(`Bloqueado: ${c.error}`, '');
      continue;
    }
    l.push(
      `- Veredicto del juez: **${ETIQUETA[c.veredicto]}** · esperado: ${ETIQUETA[c.esperado]} · ${c.supera ? 'coincide' : 'NO coincide'}`,
      `- Desacuerdos por dimensión: ${c.desacuerdos.join('; ') || 'ninguno'}`,
      `- Citas que no están en las pantallas: ${c.citasMalas.join('; ') || 'ninguna'}`,
      `- Modelo informado: \`${c.modelo}\` · respuesta \`${c.id}\``,
      '',
    );
    for (const nombre of ['claridad', 'suficiencia', 'anticipada']) {
      for (const s of ['sesion1', 'sesion2']) {
        const x = c.respuesta[nombre][s];
        l.push(`- ${nombre}, ${s}: **${x.resultado}**. ${x.motivo}${x.cita ? ` Cita: «${x.cita}»` : ''}`);
      }
    }
    for (const d of DIMENSIONES) {
      const x = c.respuesta[d];
      l.push(`- ${d}: **${x.resultado}**. ${x.motivo} Citas: «${x.cita1}» / «${x.cita2}»`);
    }
    l.push('');
  }
  l.push('## Cotejo de QA', '', '- [ ] Las citas respaldan lo que dice cada motivo.', '- [ ] Revisado por: ', '');
  return l.join('\n');
}

export async function calibrar({ live = false, repetir = false, clave, fetchFn = fetch, evidencias = join(RAIZ, 'evidencias'), ahora = new Date() } = {}) {
  const rubrica = leer('rubrica.md');
  const controlesTexto = leer('controles.json');
  const controles = JSON.parse(controlesTexto);
  const esperados = JSON.parse(leer('clave.json'));
  const pedidos = Object.entries(esperados).map(([caso, e]) => ({
    caso,
    esperado: e,
    cuerpo: solicitud(rubrica, controles[e.par[0]], controles[e.par[1]]),
  }));
  const huella = huellaDe(rubrica, controlesTexto);

  // Estimación por exceso: 3 caracteres por token y la salida al máximo.
  const maximo = pedidos.reduce((t, p) => t + coste(JSON.stringify(p.cuerpo).length / 3, MAX_SALIDA), 0);
  if (maximo > TOPE_USD) throw new Error(`La ejecución podría costar USD ${maximo.toFixed(4)}, más que el tope. No se llamó.`);

  if (!live) {
    return {
      enviado: false,
      texto: [
        'Modo de revisión: no se llamó a OpenAI ni se leyó la clave.',
        `Se harían ${pedidos.length} llamadas a ${MODELO}, sin reintentos. Coste máximo: USD ${maximo.toFixed(4)}.`,
        '',
        'Rúbrica que recibe el juez:',
        rubrica,
        ...pedidos.map((p) => `--- ${p.caso}\n${p.cuerpo.input}`),
      ].join('\n'),
    };
  }

  if (!clave?.trim()) throw new Error('Falta la variable OPENAI_API_KEY en esta ventana.');
  const anteriores = existsSync(evidencias)
    ? readdirSync(evidencias).filter((d) => {
        const f = join(evidencias, d, 'calibracion.json');
        if (!existsSync(f)) return false;
        const a = JSON.parse(readFileSync(f, 'utf8'));
        return a.huella === huella && a.controles.every((c) => !c.error);
      })
    : [];
  if (anteriores.length && !repetir) {
    throw new Error(`Ya se calibró con esta rúbrica (evidencias/${anteriores.at(-1)}). No se llamó. Para repetir: --repetir.`);
  }

  const corrida = ahora.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const carpeta = join(evidencias, corrida);
  mkdirSync(carpeta, { recursive: true });
  const guardar = (nombre, contenido) =>
    writeFileSync(join(carpeta, nombre), typeof contenido === 'string' ? contenido : `${JSON.stringify(contenido, null, 2)}\n`, 'utf8');

  const resultados = [];
  let gasto = 0;
  let detener = '';
  for (const p of pedidos) {
    const base = { caso: p.caso, par: p.esperado.par, esperado: p.esperado.veredicto, supera: false };
    if (detener) {
      resultados.push({ ...base, error: `No se envió: ${detener}` });
      continue;
    }
    guardar(`${p.caso}-entrada.json`, p.cuerpo);
    try {
      const r = await fetchFn(URL_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${clave.trim()}` },
        body: JSON.stringify(p.cuerpo),
        signal: AbortSignal.timeout(120_000),
      });
      const cuerpo = await r.json();
      if (!r.ok) {
        // Solo tipo y código: el mensaje de un proveedor puede citar parte de la credencial.
        detener = `OpenAI respondió ${r.status} (${cuerpo.error?.type ?? 'sin tipo'}, ${cuerpo.error?.code ?? 'sin código'}).`;
        resultados.push({ ...base, error: detener });
        continue;
      }
      guardar(`${p.caso}-respuesta.json`, cuerpo);
      gasto += coste(cuerpo.usage?.input_tokens ?? 0, cuerpo.usage?.output_tokens ?? 0);
      const respuesta = JSON.parse(textoDeRespuesta(cuerpo));
      const { input } = p.cuerpo;
      const { sesion1, sesion2 } = JSON.parse(input);
      const { veredicto, citasMalas } = decidir(respuesta, sesion1, sesion2);
      resultados.push({
        ...base,
        veredicto,
        citasMalas,
        ...cotejar(p.esperado, veredicto, respuesta),
        respuesta,
        modelo: cuerpo.model,
        id: cuerpo.id,
        uso: cuerpo.usage,
      });
    } catch (e) {
      resultados.push({ ...base, error: e instanceof Error ? e.message : 'Error desconocido.' });
    }
  }

  const resultado = {
    corrida,
    fecha: ahora.toISOString(),
    huella,
    costeUsd: gasto,
    supera: resultados.every((c) => c.supera),
    controles: resultados,
  };
  guardar('calibracion.json', resultado);
  guardar('rubrica.md', rubrica);
  guardar('resumen.md', resumen(resultado));

  // Índice con el mismo formato que el de las pruebas, para la hoja «Evidencias» y el respaldo.
  const local = ahora.toLocaleString('sv-SE'); // fecha y hora de este equipo
  const filas = readdirSync(carpeta)
    .filter((a) => !a.startsWith('indice.'))
    .sort()
    .map((archivo) => {
      const caso = /^(CAL\d\d)-/.exec(archivo)?.[1] ?? '';
      const control = resultados.find((c) => c.caso === caso);
      return {
        corrida,
        fecha: local,
        origen: 'Juez IA con ejemplos de QA',
        despliegue: 'no aplica',
        caso,
        paso: '',
        tipo: caso ? 'Datos para el juez' : 'Texto',
        descripcion: archivo.replace(/\.(json|md)$/, '').replace(/^CAL\d\d-/, ''),
        tarea: '#90',
        resultado: control ? (control.error ? 'Bloqueado' : control.supera ? 'Coincide' : 'No coincide') : '',
        archivo,
      };
    });
  const columnas = ['Corrida', 'Fecha', 'Origen', 'Despliegue', 'Caso', 'Paso', 'Tipo', 'Descripción', 'Tarea', 'Resultado automático', 'Ruta'];
  const celda = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const csv = [columnas, ...filas.map((f) => [f.corrida, f.fecha, f.origen, f.despliegue, f.caso, f.paso, f.tipo, f.descripcion, f.tarea, f.resultado, join(basename(RAIZ), 'evidencias', corrida, f.archivo)])];
  guardar('indice.json', filas);
  guardar('indice.csv', `﻿${csv.map((f) => f.map(celda).join(';')).join('\r\n')}\r\n`);

  const lineas = resultados.map((c) =>
    c.error
      ? `${c.caso}: Bloqueado. ${c.error}`
      : `${c.caso}: ${ETIQUETA[c.veredicto]} (esperado: ${ETIQUETA[c.esperado]}) → ${c.supera ? 'coincide' : 'NO coincide'}${c.desacuerdos.length ? ` · ${c.desacuerdos.join('; ')}` : ''}`,
  );
  return {
    enviado: true,
    resultado,
    carpeta,
    texto: [...lineas, `Calibración ${resultado.supera ? 'SUPERADA' : 'NO SUPERADA'} · USD ${gasto.toFixed(4)}`, `Detalle: evidencias\\${corrida}\\resumen.md`].join('\n'),
  };
}

if (import.meta.main) {
  const argumentos = process.argv.slice(2);
  const desconocidos = argumentos.filter((a) => !['--live', '--repetir'].includes(a));
  try {
    if (desconocidos.length) throw new Error(`Opción desconocida: ${desconocidos.join(' ')}`);
    const live = argumentos.includes('--live');
    const r = await calibrar({ live, repetir: argumentos.includes('--repetir'), clave: live ? process.env.OPENAI_API_KEY : undefined });
    console.log(r.texto);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
