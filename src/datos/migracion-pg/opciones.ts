import type { Alcances } from './ejecutar';

export interface OpcionesMigracion {
  aplicar: boolean;
  aceptarDiferencias: boolean;
  sobreExistente: boolean;
  alcances: Alcances;
  /** Nombres de copiadores (`--solo users,roles`); `null` = todos. */
  solo: string[] | null;
  lote: number | null;
}

export const USO =
  'Uso: node dist/datos/migracion-pg/migrar-pg.js (--todas | --control | --empresa <id>) [--aplicar] [--solo a,b] [--lote N]\n' +
  '  --todas       control y todas las empresas de la base de control de Mongo\n' +
  '  --control     solo las colecciones de la base de control\n' +
  '  --empresa id  solo esa empresa (con --control también copia el control)\n' +
  '  --aplicar     escribe. Sin él corre en seco: copia dentro de una transacción que se deshace\n' +
  '                y muestra el informe (verificaciones y documentos que no caben).\n' +
  '                Si algo no cuadra o no cabe, deshace ese alcance completo.\n' +
  '  --aceptar-diferencias  confirma aunque haya diferencias (solo tras revisarlas)\n' +
  '  --sobre-existente      permite tablas con filas; lo que ya está NO se actualiza\n' +
  '  --solo a,b    solo esos copiadores (por nombre)\n' +
  'Variables: MONGODB_URI (y CONTROL_MONGODB_URI) y DATABASE_URL_MIGRACIONES (conexión con el rol dueño).';

function valorDe(argv: string[], bandera: string): string | undefined | null {
  const i = argv.indexOf(bandera);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  return !v || v.startsWith('--') ? null : v;
}

/** Lee los argumentos. Devuelve `null` si el alcance no es explícito o hay un valor mal puesto. */
export function leerOpcionesMigracion(argv: string[]): OpcionesMigracion | null {
  const empresa = valorDe(argv, '--empresa');
  const solo = valorDe(argv, '--solo');
  const lote = valorDe(argv, '--lote');
  if (empresa === null || solo === null || lote === null) return null;
  const todas = argv.includes('--todas');
  const control = argv.includes('--control');
  if (todas && empresa) return null; // «una» y «todas» a la vez es un error de tecleo
  if (!todas && !control && !empresa) return null;
  const n = lote === undefined ? null : Number(lote);
  if (n !== null && (!Number.isInteger(n) || n < 1)) return null;
  return {
    aplicar: argv.includes('--aplicar'),
    aceptarDiferencias: argv.includes('--aceptar-diferencias'),
    sobreExistente: argv.includes('--sobre-existente'),
    alcances: { control: todas || control, empresas: todas ? 'todas' : (empresa ?? null) },
    solo: solo ? solo.split(',').map((s) => s.trim()).filter(Boolean) : null,
    lote: n,
  };
}
