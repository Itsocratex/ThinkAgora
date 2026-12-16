/**
 * Índice de las evidencias de una corrida: una fila por archivo guardado, con su caso, su tarea de Azure
 * y el resultado automático. Escribe indice.csv (para pegar en la hoja «Evidencias» del Excel) e indice.json
 * (lo usa `npm run respaldo`) dentro de la carpeta de la corrida.
 */
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';

type Estado = 'Pasó' | 'Falló' | 'Omitida';
const ESTADO: Record<string, Estado> = { passed: 'Pasó', failed: 'Falló', timedOut: 'Falló', interrupted: 'Falló', skipped: 'Omitida' };

type Fila = {
  corrida: string; fecha: string; origen: string; despliegue: string; caso: string; paso: string; tipo: string;
  descripcion: string; tarea: string; resultado: string; ruta: string; archivo: string;
};

const CABECERA: [keyof Fila, string][] = [
  ['corrida', 'Corrida'], ['fecha', 'Fecha'], ['origen', 'Origen'], ['despliegue', 'Despliegue'], ['caso', 'Caso'],
  ['paso', 'Paso'], ['tipo', 'Tipo'], ['descripcion', 'Descripción'], ['tarea', 'Tarea'],
  ['resultado', 'Resultado automático'], ['ruta', 'Ruta'],
];

const archivos = (carpeta: string, base = ''): string[] =>
  readdirSync(join(carpeta, base), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? archivos(carpeta, join(base, e.name)) : [join(base, e.name)],
  );

const numero = (caso: string) => Number(caso.replace(/\D/g, '')) || 9999;

class ReporteEvidencias implements Reporter {
  private resultados: { titulo: string; estado: string }[] = [];
  private casos = new Map<string, { tareas: Set<string>; estados: Set<Estado> }>();

  onTestEnd(test: TestCase, result: TestResult) {
    this.resultados.push({ titulo: test.title, estado: result.status });
    const id = test.title.match(/^(CP\d+|CAL\d+)/)?.[1];
    if (!id) return;
    const caso = this.casos.get(id) ?? { tareas: new Set<string>(), estados: new Set<Estado>() };
    for (const t of test.tags) caso.tareas.add(t.replace('@', '#'));
    caso.estados.add(ESTADO[result.status] ?? 'Falló');
    this.casos.set(id, caso);
  }

  onEnd() {
    try {
      this.escribir();
      if (process.env.MODO_CI === 'qa') {
        writeFileSync('resultados/criticos.json', JSON.stringify(this.resultados));
      }
    } catch (error) {
      console.error('No se pudo generar el índice de evidencias:', error);
    }
  }

  private resultadoDe(caso: string) {
    const e = this.casos.get(caso)?.estados;
    if (!e) return '';
    if (e.has('Falló')) return 'Falló';
    if (e.has('Pasó')) return e.has('Omitida') ? 'Pasó (con pruebas omitidas)' : 'Pasó';
    return 'Omitida';
  }

  private escribir() {
    const corrida = process.env.CORRIDA!;
    const carpeta = join('evidencias', corrida);
    if (!existsSync(carpeta)) return;
    const raiz = basename(process.cwd());
    const origen = process.env.BASE_URL ?? 'Datos simulados';
    const despliegue = process.env.DESPLIEGUE ?? 'sin indicar';

    const filas: Fila[] = archivos(carpeta)
      .filter((a) => !/^indice\.(csv|json)$/.test(a))
      .map((archivo) => {
        const nombre = basename(archivo, extname(archivo));
        const ext = extname(archivo).toLowerCase();
        let caso = '', paso = '', descripcion = nombre;
        let m: RegExpMatchArray | null;
        if ((m = nombre.match(/^(CP\d+|CAL\d+)-p(\d+)-(.+)$/))) [, caso, paso, descripcion] = [m[0], m[1], `Paso ${m[2]}`, m[3]];
        else if ((m = nombre.match(/^(CP\d+)-(S\d+)-(.+)$/))) [, caso, paso, descripcion] = [m[0], m[1], m[2], m[3]];
        else if ((m = nombre.match(/^(CP\d+)-(.+)$/))) [, caso, descripcion] = [m[0], m[1], m[2]];
        else if (/^91[\\/]S\d+$/.test(join(archivo.slice(0, -ext.length)))) [caso, paso, descripcion] = ['CP04', nombre, 'datos para el juez'];
        else if (archivo.replace(/\\/g, '/') === '91/pares.json') [caso, descripcion] = ['CP24', 'pares para el juez'];
        const tipo =
          nombre === 'sesiones' ? 'Sesiones abiertas'
          : ext === '.png' ? 'Captura'
          : ext === '.txt' ? 'Texto'
          : ext === '.json' ? 'Datos para el juez'
          : ext === '.zip' ? 'Traza'
          : 'Archivo';
        const ruta = join(raiz, 'evidencias', corrida, archivo);
        const hecho = statSync(join(carpeta, archivo)).mtime;
        const fecha = new Date(hecho.getTime() - hecho.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace('T', ' ');
        const tarea = caso ? [...(this.casos.get(caso)?.tareas ?? [])].join(' ') : '';
        return { corrida, fecha, origen, despliegue, caso, paso, tipo, descripcion, tarea, resultado: this.resultadoDe(caso), ruta, archivo };
      })
      .sort((a, b) => numero(a.caso) - numero(b.caso) || a.paso.localeCompare(b.paso, 'es', { numeric: true }) || a.archivo.localeCompare(b.archivo));

    // Los archivos de la carpeta 91 pertenecen a #91 aunque no los guarde una prueba con etiqueta.
    for (const f of filas) if (!f.tarea && /^91[\\/]/.test(f.archivo)) f.tarea = '#91';

    const comillas = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csv = [CABECERA.map(([, t]) => comillas(t)).join(';'), ...filas.map((f) => CABECERA.map(([k]) => comillas(f[k])).join(';'))];
    // BOM para que Excel abra bien los acentos; «;» porque Excel en español lo usa como separador.
    writeFileSync(join(carpeta, 'indice.csv'), `﻿${csv.join('\r\n')}\r\n`, 'utf8');
    writeFileSync(join(carpeta, 'indice.json'), JSON.stringify(filas, null, 2), 'utf8');
    console.log(`Evidencias: ${filas.length} archivos indexados en ${join(carpeta, 'indice.csv')}`);
  }
}

export default ReporteEvidencias;
