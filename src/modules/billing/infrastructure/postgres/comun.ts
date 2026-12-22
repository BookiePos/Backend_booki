/**
 * Fila Postgres → objeto plano de dominio, el mismo que armaba `aPlano` en Mongo:
 * sin `seq`, con `id`/`_id`, sin los campos nulos (en Mongo un campo sin valor no
 * existe) salvo los `default: null` de Mongoose (`conservarNulos`). A diferencia de
 * las tablas de empresa, `businessId` SÍ sale: es un dato del documento.
 */
export function aPlanoControl<T>(fila: Record<string, unknown>, conservarNulos: readonly string[] = []): T {
  const plano: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fila)) {
    if (k === 'seq') continue;
    if (v === undefined || (v === null && !conservarNulos.includes(k))) continue;
    plano[k] = v;
  }
  return { ...plano, _id: plano.id } as unknown as T;
}

/**
 * Error de duplicado con la misma forma que el E11000 de Mongo (`code: 11000`),
 * que es lo que entiende el resto de la app.
 */
export function errorDuplicado(indice: string): Error {
  return Object.assign(new Error(`E11000 duplicate key error: ${indice}`), { code: 11000 });
}
