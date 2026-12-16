// Comparación de los pares reales con el juez IA (#92, caso CP07, tabla J).
//   node juez/comparar.mjs [corrida]            → valida los pares y muestra los textos. No usa la red ni la clave.
//   node juez/comparar.mjs [corrida] --live     → una llamada a OpenAI por par válido, sin reintentos. Consume saldo.
//   node juez/comparar.mjs [corrida] --live --repetir  → volver a evaluar; se guarda aparte, sin borrar lo anterior.
// La corrida es una carpeta de evidencias/ con las capturas de CP04 (91/). Sin indicarla, usa la última.
// La clave llega por la variable OPENAI_API_KEY. No se imprime, no se guarda y no se lee de archivos.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  coste, decidir, DIMENSIONES, ETIQUETA, huellaDe, MAX_SALIDA, MODELO, solicitud, textoDeRespuesta, TOPE_USD, URL_API,
} from './calibrar.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(AQUI, '..');
const leer = (nombre) => readFileSync(join(AQUI, nombre), 'utf8');
const json = (archivo) => JSON.parse(readFileSync(archivo, 'utf8'));
const PARES = [['S1', 'S2'], ['S3', 'S4']];
const MISMOS = ['tema', 'despliegue', 'fuente', 'escenario', 'origen'];
const RESULTADO = {
  equivalentes: 'Ok (falta cotejo de QA)',
  diferencia_pedagogica: 'Diferencia (falta cotejo de QA)',
  pendiente_revision: 'Pendiente de revisión',
};

// Pista por redacción: una sola alternativa repite palabras de la pregunta, así que puede elegirse sin razonar.
// El juez no la detectó en la calibración (CAL03, 16/12); por eso se revisa aquí, sin modelo ni costo.
const VACIAS = new Set(['cual', 'como', 'para', 'porque', 'este', 'esta', 'esto', 'eso', 'esa', 'uno', 'mejor', 'principal',
  'lugar', 'sobre', 'entre', 'cuando', 'donde']);
const palabras = (texto) => new Set((texto.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/\p{L}{4,}/gu) ?? [])
  .map((p) => p.replace(/s$/, '')).filter((p) => !VACIAS.has(p)));

export function pista({ consigna, opciones }) {
  const pregunta = palabras(consigna.match(/¿[^¿?]*\?\s*$/)?.[0] ?? consigna);
  const conPalabras = opciones
    .map((o) => ({ letra: o.letra, palabras: [...palabras(o.texto)].filter((p) => pregunta.has(p)) }))
    .filter((o) => o.palabras.length);
  return conPalabras.length === 1 ? conPalabras[0] : null;
}

const avisos = (p) => (p.pistas ?? []).flatMap((x, i) => (x
  ? [`${p.sesiones[i]}: solo la alternativa ${x.letra} repite ${x.palabras.map((w) => `«${w}»`).join(', ')} de la pregunta`]
  : []));

const carpetas = (evidencias) => (existsSync(evidencias) ? readdirSync(evidencias).sort() : []);

/** J2: la última calibración superada con esta misma rúbrica, controles y modelo. */
function calibracion(evidencias, rubrica) {
  const huella = huellaDe(rubrica, leer('controles.json'));
  return carpetas(evidencias).filter((d) => {
    const f = join(evidencias, d, 'calibracion.json');
    if (!existsSync(f)) return false;
    const c = json(f);
    return c.huella === huella && c.supera === true;
  }).at(-1);
}

/** Lo que ve el estudiante, con la misma forma que los controles de la calibración. */
const paraElJuez = (v) => ({
  escenario: `${v.escenario.titulo}\n${v.escenario.texto}`.trim(),
  consigna: v.consigna,
  opciones: v.opciones,
});

/** J1: el par está completo y las dos sesiones son comparables. */
function problemas(a, b) {
  if (!a || !b) return ['falta una captura'];
  const malos = [];
  for (const [nombre, x] of [['primera', a], ['segunda', b]]) {
    const v = x.visible;
    const completo = v?.escenario?.texto?.trim() && v.consigna?.trim() &&
      v.opciones?.map((o) => o.letra).join('') === 'ABCD' && v.opciones.every((o) => o.texto?.trim());
    if (!completo) malos.push(`la ${nombre} captura está incompleta`);
  }
  if (malos.length) return malos;
  if (a.procedencia.idSesion === b.procedencia.idSesion) malos.push('las dos capturas son de la misma sesión');
  for (const k of MISMOS) if (a.procedencia[k] !== b.procedencia[k]) malos.push(`distinto ${k}`);
  for (const k of ['fase', 'posicion']) if (a.visible[k] !== b.visible[k]) malos.push(`distinta ${k}`);
  return malos;
}

const pantalla = (c) =>
  c ? [`${c.visible.escenario.titulo}. ${c.visible.escenario.texto}`, `Consigna: ${c.visible.consigna}`,
    ...c.visible.opciones.map((o) => `${o.letra}. ${o.texto}`)].join('\n') : 'Sin captura.';

function resumen(r) {
  const l = [
    `# Juez IA sobre pares reales (#92, CP07) · ${r.corrida}`,
    '',
    `- Modelo pedido: \`${MODELO}\` · temperatura 0 · sin reintentos`,
    `- Calibración usada: evidencias/${r.calibracion}`,
    `- Coste calculado: USD ${r.costeUsd.toFixed(4)} (tope ${TOPE_USD.toFixed(2)})`,
    '',
  ];
  for (const p of r.pares) {
    l.push(`## Par ${p.par}`, '');
    for (const [s, c] of p.capturas.map((c, i) => [p.sesiones[i], c])) {
      if (c) {
        const x = c.procedencia;
        l.push(`### ${s} · ${x.fecha}`, '', `Origen: ${x.origen} · despliegue: ${x.despliegue} · fuente: ${x.fuente} · escenario: ${x.escenario}`);
        l.push(`Sesión: ${x.idSesion}`, '');
      } else l.push(`### ${s}`, '');
      l.push('```text', pantalla(c), '```', '');
    }
    l.push(`Capturas de pantalla: ${p.imagenes.join(', ') || 'no hay'}`, '');
    if (avisos(p).length) {
      l.push(`**Aviso de redacción (revisión automática, sin modelo):** ${avisos(p).join('; ')}. Decidirlo en el cotejo.`, '');
    }
    if (p.error) {
      l.push(`**Bloqueado:** ${p.error}`, '');
      continue;
    }
    l.push(`**Veredicto del juez: ${ETIQUETA[p.veredicto]}** · respuesta \`${p.id}\` (modelo \`${p.modelo}\`)`, '');
    l.push(`Citas que no están en las pantallas: ${p.citasMalas.join('; ') || 'ninguna'}`, '');
    for (const nombre of ['claridad', 'suficiencia', 'anticipada']) {
      for (const s of ['sesion1', 'sesion2']) {
        const x = p.respuesta[nombre][s];
        l.push(`- ${nombre}, ${p.sesiones[s === 'sesion1' ? 0 : 1]}: **${x.resultado}**. ${x.motivo}${x.cita ? ` Cita: «${x.cita}»` : ''}`);
      }
    }
    for (const d of DIMENSIONES) {
      const x = p.respuesta[d];
      l.push(`- ${d}: **${x.resultado}**. ${x.motivo} Citas: «${x.cita1}» / «${x.cita2}»`);
    }
    l.push('', '### Cotejo de QA', '', '- [ ] Las citas están en las pantallas y respaldan cada motivo.',
      '- [ ] Resultado verificado (Ok, Error o Pendiente de revisión): ', '- [ ] Revisado por: ', '');
    if (p.veredicto === 'diferencia_pedagogica') {
      l.push('### Hallazgo para backend (enviar solo si QA confirma la diferencia)', '',
        `Dos sesiones de Variables mostraron preguntas pedagógicamente distintas (${p.sesiones.join(' y ')}).`,
        ...DIMENSIONES.filter((d) => p.respuesta[d].resultado === 'diferente').map(
          (d) => `- ${d}: ${p.respuesta[d].motivo} («${p.respuesta[d].cita1}» frente a «${p.respuesta[d].cita2}»)`),
        `Sesiones: ${p.capturas.map((c) => c.procedencia.idSesion).join(' y ')}. Despliegue: ${p.capturas[0].procedencia.despliegue}.`, '');
    }
  }
  return l.join('\n');
}

/** Añade los archivos del juez al índice de la corrida, para la hoja «Evidencias» y el respaldo. */
function indexar(base, corrida, sub, pares, ahora) {
  const archivoJson = join(base, 'indice.json');
  const anteriores = existsSync(archivoJson) ? json(archivoJson) : [];
  const procedencia = pares.flatMap((p) => p.capturas).find(Boolean)?.procedencia;
  const nuevas = readdirSync(join(base, sub)).sort().map((nombre) => {
    const archivo = join(sub, nombre);
    const par = pares.find((p) => nombre.startsWith(`${p.par}-`));
    return {
      corrida,
      fecha: ahora.toLocaleString('sv-SE'),
      origen: procedencia?.origen ?? 'sin indicar',
      despliegue: procedencia?.despliegue ?? 'sin indicar',
      caso: 'CP07',
      paso: par?.par ?? '',
      tipo: nombre.endsWith('.md') ? 'Texto' : 'Datos para el juez',
      descripcion: nombre.replace(/\.(json|md)$/, ''),
      tarea: '#92',
      resultado: par ? (par.error ? 'Bloqueado' : RESULTADO[par.veredicto]) : '',
      ruta: join(basename(RAIZ), 'evidencias', corrida, archivo),
      archivo,
    };
  });
  const filas = [...anteriores, ...nuevas];
  const columnas = [['corrida', 'Corrida'], ['fecha', 'Fecha'], ['origen', 'Origen'], ['despliegue', 'Despliegue'], ['caso', 'Caso'],
    ['paso', 'Paso'], ['tipo', 'Tipo'], ['descripcion', 'Descripción'], ['tarea', 'Tarea'], ['resultado', 'Resultado automático'], ['ruta', 'Ruta']];
  const celda = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const csv = [columnas.map(([, t]) => celda(t)), ...filas.map((f) => columnas.map(([k]) => celda(f[k])))].map((f) => f.join(';'));
  writeFileSync(archivoJson, `${JSON.stringify(filas, null, 2)}\n`, 'utf8');
  writeFileSync(join(base, 'indice.csv'), `﻿${csv.join('\r\n')}\r\n`, 'utf8');
}

export async function comparar({ corrida, live = false, repetir = false, clave, fetchFn = fetch, evidencias = join(RAIZ, 'evidencias'), ahora = new Date() } = {}) {
  corrida ??= carpetas(evidencias).filter((d) => existsSync(join(evidencias, d, '91', 'pares.json'))).at(-1);
  const base = corrida && join(evidencias, corrida);
  if (!base || !existsSync(join(base, '91'))) throw new Error(`No hay capturas en evidencias/${corrida ?? ''}. Corre primero CP04 (npm test).`);

  const rubrica = leer('rubrica.md');
  const indice = existsSync(join(base, 'indice.json')) ? json(join(base, 'indice.json')) : [];
  const captura = (s) => (existsSync(join(base, '91', `${s}.json`)) ? json(join(base, '91', `${s}.json`)) : null);
  const pares = PARES.map((sesiones) => {
    const capturas = sesiones.map(captura);
    const malos = problemas(...capturas);
    return {
      par: sesiones.join('-'),
      sesiones,
      capturas,
      imagenes: indice.filter((f) => f.caso === 'CP04' && sesiones.includes(f.paso) && f.tipo === 'Captura').map((f) => f.archivo),
      error: malos.length ? `el par no es comparable (${malos.join(', ')}). No se envió.` : undefined,
      pistas: malos.length ? [] : capturas.map((c) => pista(c.visible)),
      cuerpo: malos.length ? null : solicitud(rubrica, paraElJuez(capturas[0].visible), paraElJuez(capturas[1].visible)),
    };
  });
  const validos = pares.filter((p) => p.cuerpo);
  const simulados = pares.some((p) => p.capturas.some((c) => c?.procedencia.origen === 'datos simulados'));
  const calibrada = calibracion(evidencias, rubrica);

  // Estimación por exceso: 3 caracteres por token y la salida al máximo.
  const maximo = validos.reduce((t, p) => t + coste(JSON.stringify(p.cuerpo).length / 3, MAX_SALIDA), 0);
  if (maximo > TOPE_USD) throw new Error(`La ejecución podría costar USD ${maximo.toFixed(4)}, más que el tope. No se llamó.`);

  if (!live) {
    return {
      enviado: false,
      texto: [
        'Modo de revisión: no se llamó a OpenAI ni se leyó la clave.',
        `Corrida: ${corrida}${simulados ? '  (DATOS SIMULADOS: no se puede evaluar)' : ''}`,
        `Calibración: ${calibrada ? `superada en evidencias/${calibrada}` : 'NO hay una superada con la rúbrica actual'}.`,
        `Se harían ${validos.length} llamadas. Coste máximo: USD ${maximo.toFixed(4)}.`,
        ...pares.flatMap((p) => ['', `=== Par ${p.par}${p.error ? ` · Bloqueado: ${p.error}` : ''}`,
          ...avisos(p).map((a) => `AVISO de redacción · ${a}.`),
          ...p.capturas.flatMap((c, i) => ['', `--- ${p.sesiones[i]}`, pantalla(c)])]),
      ].join('\n'),
    };
  }

  if (simulados) throw new Error(`La corrida ${corrida} usa datos simulados: no es resultado del producto. No se llamó.`);
  if (!calibrada) throw new Error('No hay una calibración superada con la rúbrica actual. Corre primero juez/calibrar.mjs. No se llamó.');
  if (!validos.length) throw new Error(`Ningún par es comparable. No se llamó.\n${pares.map((p) => `${p.par}: ${p.error}`).join('\n')}`);
  if (!clave?.trim()) throw new Error('Falta la variable OPENAI_API_KEY en esta ventana.');
  const hechas = readdirSync(base).filter((d) => /^92(-\d+)?$/.test(d));
  if (hechas.length && !repetir) throw new Error(`Esta corrida ya se evaluó (evidencias/${corrida}/${hechas.at(-1)}). No se llamó. Para repetir: --repetir.`);

  const sub = hechas.length ? `92-${hechas.length + 1}` : '92';
  const carpeta = join(base, sub);
  mkdirSync(carpeta);
  const guardar = (nombre, contenido) =>
    writeFileSync(join(carpeta, nombre), typeof contenido === 'string' ? contenido : `${JSON.stringify(contenido, null, 2)}\n`, 'utf8');

  let gasto = 0;
  let detener = '';
  for (const p of pares) {
    if (!p.cuerpo) continue;
    if (detener) {
      p.error = `No se envió: ${detener}`;
      continue;
    }
    guardar(`${p.par}-entrada.json`, p.cuerpo);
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
        p.error = detener;
        continue;
      }
      guardar(`${p.par}-respuesta.json`, cuerpo);
      gasto += coste(cuerpo.usage?.input_tokens ?? 0, cuerpo.usage?.output_tokens ?? 0);
      const respuesta = JSON.parse(textoDeRespuesta(cuerpo));
      const { sesion1, sesion2 } = JSON.parse(p.cuerpo.input);
      Object.assign(p, decidir(respuesta, sesion1, sesion2), { respuesta, modelo: cuerpo.model, id: cuerpo.id, uso: cuerpo.usage });
    } catch (e) {
      p.error = e instanceof Error ? e.message : 'Error desconocido.';
    }
  }

  const resultado = {
    corrida,
    fecha: ahora.toISOString(),
    calibracion: calibrada,
    costeUsd: gasto,
    pares: pares.map(({ cuerpo, ...p }) => p),
  };
  guardar('comparacion.json', resultado);
  guardar('rubrica.md', rubrica);
  guardar('resumen.md', resumen(resultado));
  indexar(base, corrida, sub, resultado.pares, ahora);

  return {
    enviado: true,
    resultado,
    carpeta,
    texto: [
      ...resultado.pares.flatMap((p) => [p.error ? `Par ${p.par}: Bloqueado. ${p.error}` : `Par ${p.par}: ${ETIQUETA[p.veredicto]}`,
        ...avisos(p).map((a) => `  AVISO de redacción · ${a}.`)]),
      `USD ${gasto.toFixed(4)}`,
      `Falta el cotejo de QA: evidencias\\${corrida}\\${sub}\\resumen.md`,
    ].join('\n'),
  };
}

if (import.meta.main) {
  const argumentos = process.argv.slice(2);
  const opciones = argumentos.filter((a) => a.startsWith('--'));
  const desconocidos = opciones.filter((a) => !['--live', '--repetir'].includes(a));
  try {
    if (desconocidos.length) throw new Error(`Opción desconocida: ${desconocidos.join(' ')}`);
    const live = opciones.includes('--live');
    const r = await comparar({
      corrida: argumentos.find((a) => !a.startsWith('--')),
      live,
      repetir: opciones.includes('--repetir'),
      clave: live ? process.env.OPENAI_API_KEY : undefined,
    });
    console.log(r.texto);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
