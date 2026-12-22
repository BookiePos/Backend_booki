import { Injectable } from '@nestjs/common';
import { and, eq, getTableColumns, inArray, ne, sql } from 'drizzle-orm';
import type { TipoResolucion } from '../../../einvoicing/domain/resolucion-tipos';
import { TIPO_RESOLUCION_POR_DEFECTO } from '../../../einvoicing/domain/resolucion-tipos';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import {
  SedeCodigoDuplicadoError,
  type CambiosSede,
  type NuevaSede,
  type ResolucionFeData,
  type SedeConNit,
  type SedeData,
  type SedeParaChequeo,
} from '../../domain/sede';
import type { OpcionesLecturaSede, SedeRepository } from '../../domain/repositories/sede.repository';
import { esLlaveDuplicada } from './errores-pg';
import { sedes } from './sedes.schema';

type FilaSede = typeof sedes.$inferSelect;
type ResolucionPlana = Record<string, unknown>;

const { cobroQrImagen: _qr, ...COLUMNAS_SIN_QR } = getTableColumns(sedes);

/** Orden binario por código, como el índice de Mongo (no el de la intercalación de la base). */
const POR_CODIGO = sql`${sedes.code} collate "C"`;

const CAMPOS_FECHA_RESOLUCION = ['fechaResolucion', 'vigenciaDesde', 'vigenciaHasta'] as const;

/** Campos de texto que Mongoose recortaba (`trim: true`) al guardar. */
const CAMPOS_TRIM = [
  'code',
  'name',
  'businessName',
  'address',
  'nit',
  'phone',
  'legalNote',
  'nitDv',
  'ciiu',
  'departamento',
  'ciudad',
  'emailFacturacion',
] as const;

/** Campos de la sede que no son columna propia ni se escriben desde fuera. */
const NO_ESCRIBIBLES = new Set(['id', '_id', 'createdAt', 'updatedAt']);

const recortar = (v: unknown): unknown => (typeof v === 'string' ? v.trim() : v);

/** Lo que hacían los setters del esquema (`trim`, `uppercase`, defaults) en una resolución. */
function normalizarResolucion(r: ResolucionFeData): ResolucionFeData {
  const n: ResolucionPlana = { ...r };
  if (typeof n.numero === 'string') n.numero = n.numero.trim();
  if (typeof n.prefijo === 'string') n.prefijo = n.prefijo.trim().toUpperCase();
  if (typeof n.claveTecnica === 'string') n.claveTecnica = n.claveTecnica.trim();
  if (n.tipoDocumento === undefined) n.tipoDocumento = TIPO_RESOLUCION_POR_DEFECTO;
  return n as ResolucionFeData;
}

/** Normaliza los campos de la sede como lo hacía el esquema de Mongoose al guardar. */
function normalizar(campos: Record<string, unknown>): Record<string, unknown> {
  const out = { ...campos };
  for (const c of CAMPOS_TRIM) if (c in out) out[c] = recortar(out[c]);
  if (typeof out.emailFacturacion === 'string') out.emailFacturacion = out.emailFacturacion.toLowerCase();
  if (out.resolucionFe) out.resolucionFe = normalizarResolucion(out.resolucionFe as ResolucionFeData);
  if (Array.isArray(out.resolucionesFe)) {
    out.resolucionesFe = (out.resolucionesFe as ResolucionFeData[]).map(normalizarResolucion);
  }
  if (Array.isArray(out.puntosVenta)) {
    out.puntosVenta = (out.puntosVenta as Record<string, unknown>[]).map((p) => ({
      ...p,
      placa: recortar(p.placa),
      ubicacion: recortar(p.ubicacion),
      tipo: recortar(p.tipo),
    }));
  }
  if (out.cobroDigital && typeof out.cobroDigital === 'object') {
    const c = out.cobroDigital as Record<string, unknown>;
    out.cobroDigital = {
      ...c,
      qrLlave: recortar(c.qrLlave),
      qrTitular: recortar(c.qrTitular),
      conImagen: c.conImagen ?? false,
    };
  }
  return out;
}

/** Columnas de la fila a partir de los campos de dominio (`cobroDigital` se parte en dos). */
function aColumnas(campos: Record<string, unknown>): Partial<typeof sedes.$inferInsert> {
  const cols: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(normalizar(campos))) {
    if (NO_ESCRIBIBLES.has(k)) continue;
    if (k === 'cobroDigital') {
      const { qrImagen, ...resto } = (v ?? {}) as Record<string, unknown>;
      cols.cobroDigital = v ? resto : null;
      cols.cobroQrImagen = qrImagen ?? null;
    } else if (k in sedes) {
      cols[k] = v;
    }
  }
  return cols as Partial<typeof sedes.$inferInsert>;
}

/** En `set`, `undefined` borra el campo (Drizzle lo ignoraría): se convierte en `null`. */
function paraActualizar(cambios: CambiosSede): Partial<typeof sedes.$inferInsert> {
  const cols = aColumnas(Object.fromEntries(Object.entries(cambios).map(([k, v]) => [k, v ?? null])));
  // Columnas con valor por defecto que no admiten null.
  if ('resolucionesFe' in cols && cols.resolucionesFe == null) cols.resolucionesFe = [];
  if ('active' in cols && cols.active == null) cols.active = true;
  return cols;
}

function revivirFechas(r: ResolucionPlana): ResolucionPlana {
  const out = { ...r };
  for (const c of CAMPOS_FECHA_RESOLUCION) if (typeof out[c] === 'string') out[c] = new Date(out[c] as string);
  return out;
}

/**
 * Fila → objeto plano de dominio. Sin `conClaves` la clave técnica se descarta;
 * con ella se deja como propiedad NO enumerable (ni `JSON.stringify`, ni un
 * spread, ni un log la arrastran), igual que en Mongo.
 */
function aSede(fila: Partial<FilaSede>, conClaves: boolean): SedeData {
  const { businessId: _b, cobroQrImagen, resolucionFe, resolucionesFe, cobroDigital, ...resto } = fila;
  const limpiar = (bruta: ResolucionPlana): ResolucionPlana => {
    const { claveTecnica, claveTecnicaCifrada, ...publica } = revivirFechas(bruta);
    if (!conClaves) return publica;
    for (const [campo, valor] of Object.entries({ claveTecnica, claveTecnicaCifrada })) {
      if (valor !== undefined) Object.defineProperty(publica, campo, { value: valor, enumerable: false });
    }
    return publica;
  };
  const plano: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(resto)) if (v !== null && v !== undefined) plano[k] = v;
  plano._id = fila.id;
  if (resolucionFe) plano.resolucionFe = limpiar(resolucionFe as ResolucionPlana);
  plano.resolucionesFe = ((resolucionesFe ?? []) as ResolucionPlana[]).map(limpiar);
  if (cobroDigital || cobroQrImagen) {
    plano.cobroDigital = { ...(cobroDigital ?? {}), ...(cobroQrImagen ? { qrImagen: cobroQrImagen } : {}) };
  }
  return plano as unknown as SedeData;
}

/** Sedes sobre Postgres (`app.sedes`). Misma interfaz y mismos resultados que `SedeMongoRepository`. */
@Injectable()
export class SedePgRepository implements SedeRepository {
  constructor(private readonly pg: PostgresService) {}

  nuevoId(): string {
    return nuevoId();
  }

  async listar(scope?: string[] | null, opciones: OpcionesLecturaSede = {}): Promise<SedeData[]> {
    if (scope && scope.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select(COLUMNAS_SIN_QR)
        .from(sedes)
        .where(and(eq(sedes.businessId, empresa), scope ? inArray(sedes.id, scope) : undefined))
        .orderBy(POR_CODIGO),
    );
    return filas.map((f) => aSede(f, opciones.conClaves === true));
  }

  async buscarPorId(id: string, opciones: OpcionesLecturaSede = {}): Promise<SedeData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(sedes)
        .where(and(eq(sedes.businessId, empresa), eq(sedes.id, id))),
    );
    return fila ? aSede(fila, opciones.conClaves === true) : null;
  }

  async contar(): Promise<number> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select({ n: sql<number>`count(*)::int` }).from(sedes).where(eq(sedes.businessId, empresa)),
    );
    return fila?.n ?? 0;
  }

  async contarActivas(): Promise<number> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(sedes)
        .where(and(eq(sedes.businessId, empresa), eq(sedes.active, true))),
    );
    return fila?.n ?? 0;
  }

  async listarParaChequeoFiscal(scope?: string[] | null): Promise<SedeParaChequeo[]> {
    if (scope && scope.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({
          id: sedes.id,
          name: sedes.name,
          responsableInc: sedes.responsableInc,
          franquicia: sedes.franquicia,
          tipoPersona: sedes.tipoPersona,
        })
        .from(sedes)
        .where(and(eq(sedes.businessId, empresa), scope ? inArray(sedes.id, scope) : undefined))
        .orderBy(POR_CODIGO),
    );
    return filas.map((f) => ({
      id: f.id,
      name: f.name,
      ...(f.responsableInc !== null ? { responsableInc: f.responsableInc } : {}),
      ...(f.franquicia !== null ? { franquicia: f.franquicia } : {}),
      ...(f.tipoPersona !== null ? { tipoPersona: f.tipoPersona as SedeParaChequeo['tipoPersona'] } : {}),
    }));
  }

  async listarConNitSalvo(sedeId: string): Promise<SedeConNit[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({
          id: sedes.id,
          name: sedes.name,
          businessName: sedes.businessName,
          nit: sedes.nit,
          nitDv: sedes.nitDv,
          tipoPersona: sedes.tipoPersona,
          responsabilidadFiscal: sedes.responsabilidadFiscal,
          responsableIva: sedes.responsableIva,
          responsableInc: sedes.responsableInc,
          franquicia: sedes.franquicia,
          granContribuyente: sedes.granContribuyente,
          regimenRenta: sedes.regimenRenta,
          ciiu: sedes.ciiu,
          address: sedes.address,
          departamento: sedes.departamento,
          ciudad: sedes.ciudad,
          phone: sedes.phone,
          emailFacturacion: sedes.emailFacturacion,
        })
        .from(sedes)
        // `nit > ''`: con NIT, como el `$gt: ''` de Mongo.
        .where(and(eq(sedes.businessId, empresa), ne(sedes.id, sedeId), sql`${sedes.nit} > ''`)),
    );
    return filas.map((f) =>
      Object.fromEntries(Object.entries(f).filter(([, v]) => v !== null)) as unknown as SedeConNit,
    );
  }

  async idsDelEmisor(emisorId: string): Promise<string[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: sedes.id })
        .from(sedes)
        .where(and(eq(sedes.businessId, empresa), eq(sedes.emisorId, emisorId))),
    );
    return filas.map((f) => f.id);
  }

  async enlazarEmisor(sedeId: string, emisorId: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(sedes)
        .set({ emisorId })
        .where(and(eq(sedes.businessId, empresa), eq(sedes.id, sedeId))),
    );
  }

  async crear(id: string, datos: NuevaSede): Promise<SedeData> {
    const empresa = empresaParaConsulta();
    const { id: _omit, ...campos } = datos;
    const columnas = aColumnas(campos) as typeof sedes.$inferInsert;
    try {
      const [fila] = await this.pg.tenantTx((tx) =>
        tx
          .insert(sedes)
          .values({ ...columnas, id, businessId: empresa })
          .returning(),
      );
      return aSede(fila as FilaSede, false);
    } catch (err) {
      if (esLlaveDuplicada(err)) throw new SedeCodigoDuplicadoError(datos.code);
      throw err;
    }
  }

  async guardar(id: string, cambios: CambiosSede): Promise<SedeData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const valores = paraActualizar(cambios);
    const donde = and(eq(sedes.businessId, empresa), eq(sedes.id, id));
    try {
      const fila = await this.pg.tenantTx(async (tx) => {
        // Sin cambios, `update` no tiene nada que escribir: se devuelve la sede tal cual.
        if (Object.keys(valores).length === 0) return (await tx.select().from(sedes).where(donde))[0];
        return (await tx.update(sedes).set(valores).where(donde).returning())[0];
      });
      return fila ? aSede(fila, false) : null;
    } catch (err) {
      if (esLlaveDuplicada(err)) throw new SedeCodigoDuplicadoError(String(cambios.code));
      throw err;
    }
  }

  async guardarResolucion(id: string, tipo: TipoResolucion, resolucion: ResolucionFeData): Promise<void> {
    const empresa = empresaParaConsulta();
    const donde = and(eq(sedes.businessId, empresa), eq(sedes.id, id));
    // Leer y reescribir en la misma transacción, con la fila bloqueada: dos
    // resoluciones de tipos distintos a la vez no se pisan el arreglo.
    await this.pg.tenantTx(async (tx) => {
      const [fila] = await tx.select().from(sedes).where(donde).for('update');
      if (!fila) return;
      const nueva = normalizarResolucion(resolucion);
      if (tipo === 'invoice') {
        await tx.update(sedes).set({ resolucionFe: nueva }).where(donde);
      } else {
        // Una por tipo: la nueva reemplaza a la del mismo tipo.
        const resto = (fila.resolucionesFe ?? []).filter((r) => r.tipoDocumento !== tipo);
        await tx
          .update(sedes)
          .set({ resolucionesFe: [...resto, nueva] })
          .where(donde);
      }
    });
  }
}
