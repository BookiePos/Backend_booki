import type { InformeAlcance } from './tipos';

/** ¿Hay algo que revisar? Diferencia de cifras, documento que no cupo, datos sin copiador, o un alcance que falló. */
export function hayDiferencias(informes: InformeAlcance[]): boolean {
  return informes.some(
    (i) =>
      i.fallo !== undefined ||
      i.verificaciones.some((v) => !v.ok) ||
      i.copias.some((c) => c.problemas.length > 0) ||
      (i.sinCopiador?.length ?? 0) > 0,
  );
}

const formato = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(4));

/** Una tabla por alcance (control o empresa) con OK/DIFERENCIA, y debajo los documentos que no cupieron. */
export function formatearInforme(i: InformeAlcance): string {
  const t = i.alcance === 'control' ? 'control' : `empresa ${i.alcance}`;
  const lineas: string[] = [`\n== ${t} — ${i.aplicado ? 'APLICADO' : i.revertido ? 'NO APLICADO: había diferencias y se deshizo' : 'EN SECO (nada quedó escrito)'} ==`];
  if (i.fallo) {
    lineas.push(`FALLÓ: ${i.fallo}`);
    return lineas.join('\n');
  }
  const filas = i.verificaciones.map((v) => [v.tabla, v.concepto, formato(v.mongo), formato(v.pg), v.ok ? 'OK' : 'DIFERENCIA']);
  const cabecera = ['tabla', 'concepto', 'mongo', 'postgres', 'estado'];
  const anchos = cabecera.map((h, k) => Math.max(h.length, ...filas.map((f) => f[k]!.length)));
  const pintar = (f: string[]) => f.map((x, k) => (k >= 2 && k <= 3 ? x.padStart(anchos[k]!) : x.padEnd(anchos[k]!))).join('  ');
  lineas.push(pintar(cabecera), anchos.map((a) => '-'.repeat(a)).join('  '), ...filas.map(pintar));
  for (const c of i.copias) {
    lineas.push(`  ${c.nombre}: leídos ${c.leidos}, nuevos ${c.insertados}, ya estaban ${c.yaEstaban}, sin copiar ${c.problemas.length}`);
  }
  const avisos = i.copias.flatMap((c) => Object.entries(c.avisos).map(([a, n]) => `  - ${c.coleccion}: ${a} (${n} vez/veces)`));
  if (avisos.length > 0) lineas.push('Avisos (se copió, pero revisa):', ...avisos);
  if (i.copias.some((c) => c.yaEstaban > 0)) {
    lineas.push('Había filas de una copia anterior: no se actualizan. Para el corte, copia sobre tablas vacías.');
  }
  const problemas = i.copias.flatMap((c) => c.problemas);
  if (problemas.length > 0) {
    lineas.push('Documentos que NO se copiaron (no se tocaron ni se saltaron en silencio):');
    for (const p of problemas) lineas.push(`  - ${p.coleccion} ${p.id}: ${p.motivo}`);
  }
  if (i.sinCopiador?.length) {
    lineas.push('Datos de Mongo que NINGÚN copiador lee:');
    for (const s of i.sinCopiador) lineas.push(`  - ${s.coleccion}: ${s.documentos} documento(s)`);
  }
  return lineas.join('\n');
}
