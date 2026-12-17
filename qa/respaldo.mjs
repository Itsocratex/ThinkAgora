// Respaldo de las evidencias de una corrida.
//   npm run respaldo                      → la última corrida
//   npm run respaldo -- 2026-12-16T10-20-11   → una corrida concreta
// Crea respaldo/<corrida>/completo.zip (todo, con las trazas) y tarea-88.zip, tarea-89.zip, etc.
// (solo capturas, textos y datos, sin trazas) para adjuntar cada uno a su tarea en Azure.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';

const corrida = process.argv[2] ?? readdirSync('evidencias').filter((d) => /^\d{4}-\d\d-\d\dT/.test(d)).sort().pop();
const origen = corrida && join('evidencias', corrida);
if (!origen || !existsSync(join(origen, 'indice.json'))) {
  console.error(`No hay evidencias indexadas para «${corrida ?? ''}». Corre primero las pruebas (npm test).`);
  process.exit(1);
}
const filas = JSON.parse(readFileSync(join(origen, 'indice.json'), 'utf8'));
const destino = join('respaldo', corrida);
rmSync(destino, { recursive: true, force: true });
mkdirSync(destino, { recursive: true });

const comprimir = (carpeta, salida) => {
  mkdirSync(dirname(resolve(salida)), { recursive: true });
  const orden = `Compress-Archive -Path '${resolve(carpeta)}\\*' -DestinationPath '${resolve(salida)}' -Force`;
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', orden], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`No se pudo crear ${salida}`);
  return (statSync(salida).size / 1024 / 1024).toFixed(1);
};

console.log(`Corrida ${corrida} (${filas[0]?.origen ?? 'sin archivos'})`);
console.log(`  completo.zip           ${comprimir(origen, join(destino, 'completo.zip'))} MB`);

const tareas = [...new Set(filas.flatMap((f) => f.tarea.split(' ').filter(Boolean)))].sort();
for (const tarea of tareas) {
  const temporal = join(destino, '_tmp', tarea);
  const propios = filas.filter((f) => f.tarea.split(' ').includes(tarea) && f.tipo !== 'Traza');
  for (const f of propios) cpSync(join(origen, f.archivo), join(temporal, f.archivo));
  cpSync(join(origen, 'indice.csv'), join(temporal, 'indice.csv'));
  const nombre = `tarea-${tarea.replace('#', '')}.zip`;
  console.log(`  ${nombre.padEnd(22)} ${comprimir(temporal, join(destino, nombre))} MB (${propios.length} archivos)`);
}
rmSync(join(destino, '_tmp'), { recursive: true, force: true });
console.log(`\nListo en ${resolve(destino)}\nCopia esa carpeta fuera de este equipo (Drive, OneDrive o un disco): QA se borra a las 24 h.`);
