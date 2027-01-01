import { sql } from 'drizzle-orm';
import { copiarColeccion, motivoDe, TAMANO_LOTE } from './escritor';
import { buscarSinCopiador } from './sin-copiador';
import { verificar } from './verificacion';
import type { BaseMongo, BdPg, Copiador, FuenteMongo, InformeAlcance, TxCopia } from './tipos';

export interface OpcionesCopia {
  /** Sin `aplicar` todo corre dentro de una transacción que se deshace al final (informe en seco). */
  aplicar: boolean;
  copiadores: Copiador[];
  /** Registro completo: con él se reporta lo que hay en Mongo y ningún copiador lee (también con `--solo`). */
  registro?: Copiador[];
  /** Documentos por lote (500 por defecto). */
  lote?: number;
}

export interface Alcances {
  /** Copiar las colecciones de control (empresas, directorio, restablecimientos…). */
  control: boolean;
  /** `'todas'`, el id de una empresa, o `null` para ninguna. */
  empresas: 'todas' | string | null;
}

/** Marca para deshacer la transacción del informe en seco sin tratarla como un fallo. */
class Deshacer extends Error {
  constructor(readonly informe: InformeAlcance) {
    super('deshacer');
  }
}

/**
 * La copia escribe con la conexión de migraciones, que salta RLS (rol dueño con
 * BYPASSRLS o superusuario). Con el rol de la app, RLS rechazaría las tablas de
 * control o dejaría pasar solo la empresa activa: mejor negarse antes de empezar.
 */
export async function exigirRolQueSaltaRls(bd: BdPg): Promise<void> {
  const filas = (await bd.execute(
    sql`select (rolsuper or rolbypassrls) as ok from pg_roles where rolname = current_user`,
  )) as unknown as Array<{ ok?: boolean }> | { rows?: Array<{ ok?: boolean }> };
  const lista = Array.isArray(filas) ? filas : (filas.rows ?? []);
  if (lista[0]?.ok !== true) {
    throw new Error(
      'La conexión de migraciones (DATABASE_URL_MIGRACIONES) no salta RLS: usa el rol dueño (postgres), no booki_app.',
    );
  }
}

async function enAlcance(
  bd: BdPg,
  alcance: string,
  businessId: string | null,
  aplicar: boolean,
  fn: (tx: TxCopia) => Promise<Omit<InformeAlcance, 'alcance' | 'aplicado'>>,
): Promise<InformeAlcance> {
  try {
    return await bd.transaction(async (tx) => {
      // La empresa va como variable de la transacción, igual que `withTenant`; el rol NO se cambia.
      if (businessId) await tx.execute(sql`select set_config('app.business_id', ${businessId}, true)`);
      const informe: InformeAlcance = { alcance, aplicado: aplicar, ...(await fn(tx)) };
      if (!aplicar) throw new Deshacer(informe);
      return informe;
    });
  } catch (err) {
    if (err instanceof Deshacer) return err.informe;
    return { alcance, aplicado: false, copias: [], verificaciones: [], fallo: motivoDe(err) };
  }
}

async function copiarYVerificar(
  tx: TxCopia,
  fuente: FuenteMongo,
  base: BaseMongo,
  businessId: string | null,
  copiadores: Copiador[],
  o: OpcionesCopia,
) {
  const copias = [];
  for (const cop of copiadores) copias.push(await copiarColeccion(tx, fuente, base, cop, { businessId }, o.lote ?? TAMANO_LOTE));
  const verificaciones = [];
  for (const cop of copiadores) verificaciones.push(...(await verificar(cop, { fuente, base, tx, businessId })));
  const sinCopiador = o.registro ? await buscarSinCopiador(fuente, base, o.registro) : [];
  return { copias, verificaciones, sinCopiador };
}

/** Copia el plano de control (una sola transacción). */
export function copiarControl(bd: BdPg, fuente: FuenteMongo, o: OpcionesCopia): Promise<InformeAlcance> {
  const lista = o.copiadores.filter((c) => c.alcance === 'control');
  return enAlcance(bd, 'control', null, o.aplicar, (tx) =>
    copiarYVerificar(tx, fuente, { tipo: 'control' }, null, lista, o),
  );
}

/** Copia una empresa: sus colecciones de `biz_<id>` a las tablas con su `business_id`, en UNA transacción. */
export function copiarEmpresa(
  bd: BdPg,
  fuente: FuenteMongo,
  empresa: { id: string; dbName: string },
  o: OpcionesCopia,
): Promise<InformeAlcance> {
  const lista = o.copiadores.filter((c) => c.alcance === 'empresa');
  return enAlcance(bd, empresa.id, empresa.id, o.aplicar, (tx) =>
    copiarYVerificar(tx, fuente, { tipo: 'empresa', dbName: empresa.dbName }, empresa.id, lista, o),
  );
}

/** Corre los alcances pedidos, uno tras otro. Una empresa que falla no detiene a las demás. */
export async function migrar(
  bd: BdPg,
  fuente: FuenteMongo,
  alcances: Alcances,
  o: OpcionesCopia,
  avisar: (i: InformeAlcance) => void = () => undefined,
): Promise<InformeAlcance[]> {
  await exigirRolQueSaltaRls(bd);
  const informes: InformeAlcance[] = [];
  const registrar = (i: InformeAlcance) => {
    informes.push(i);
    avisar(i);
  };
  if (alcances.control) registrar(await copiarControl(bd, fuente, o));
  if (alcances.empresas) {
    const todas = await fuente.empresas();
    const elegidas = alcances.empresas === 'todas' ? todas : todas.filter((e) => e.id === alcances.empresas);
    if (elegidas.length === 0) throw new Error(`No existe la empresa ${alcances.empresas} en la base de control de Mongo.`);
    for (const e of elegidas) registrar(await copiarEmpresa(bd, fuente, e, o));
  }
  return informes;
}
