import { Injectable } from '@nestjs/common';
import { and, eq, getTableColumns } from 'drizzle-orm';
import type { DatosEmisor } from '../../../einvoicing/domain/emisor-fiscal';
import { nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import { EmisorDuplicadoError } from '../../domain/sede';
import type {
  EmisorDeSede,
  EmisorDeSedeRepository,
} from '../../domain/repositories/emisor-de-sede.repository';
import { esLlaveDuplicada } from './errores-pg';
import { fiscalEmitters } from './sedes.schema';

/**
 * Columnas que este repositorio lee: sin `businessId` y SIN los secretos
 * (`facturaPin`, `nominaPin`, `certPasswordCifrada`), que en Mongo son
 * `select: false`. Nunca se traen.
 */
const { businessId: _b, facturaPin: _fp, nominaPin: _np, certPasswordCifrada: _cp, ...LEGIBLES } =
  getTableColumns(fiscalEmitters);

/** Columnas que `actualizarDatos` puede quitar (sin llaves ni campos obligatorios). */
const NO_QUITABLES = new Set(['id', 'nit', 'nitNorm', 'tipoAmbiente', 'habilitado', 'habilitadoNomina']);
const ESCRIBIBLES = new Set(Object.keys(LEGIBLES).filter((c) => c !== 'id' && c !== 'createdAt' && c !== 'updatedAt'));

/** `trim` de Mongoose (y `lowercase` del correo) en los textos que se escriben. */
function normalizar(campos: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(campos)) out[k] = typeof v === 'string' ? v.trim() : v;
  if (typeof out.emailFacturacion === 'string') out.emailFacturacion = out.emailFacturacion.toLowerCase();
  return out;
}

function aEmisor(fila: Record<string, unknown>): EmisorDeSede {
  return Object.fromEntries(Object.entries(fila).filter(([, v]) => v !== null && v !== undefined)) as unknown as EmisorDeSede;
}

/** Emisor fiscal que la sede mantiene al día, sobre Postgres (`app.fiscal_emitters`). */
@Injectable()
export class EmisorDeSedePgRepository implements EmisorDeSedeRepository {
  constructor(private readonly pg: PostgresService) {}

  async buscarPorId(id: string): Promise<EmisorDeSede | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select(LEGIBLES)
        .from(fiscalEmitters)
        .where(and(eq(fiscalEmitters.businessId, empresa), eq(fiscalEmitters.id, id))),
    );
    return fila ? aEmisor(fila) : null;
  }

  async buscarPorNit(nitNorm: string): Promise<EmisorDeSede | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select(LEGIBLES)
        .from(fiscalEmitters)
        .where(and(eq(fiscalEmitters.businessId, empresa), eq(fiscalEmitters.nitNorm, nitNorm))),
    );
    return fila ? aEmisor(fila) : null;
  }

  async crear(datos: DatosEmisor): Promise<EmisorDeSede> {
    const empresa = empresaParaConsulta();
    try {
      const [fila] = await this.pg.tenantTx((tx) =>
        tx
          .insert(fiscalEmitters)
          .values({ ...(normalizar({ ...datos }) as unknown as DatosEmisor), id: nuevoId(), businessId: empresa })
          .returning(LEGIBLES),
      );
      return aEmisor(fila as Record<string, unknown>);
    } catch (err) {
      if (esLlaveDuplicada(err)) throw new EmisorDuplicadoError();
      throw err;
    }
  }

  async actualizarDatos(
    id: string,
    nitNorm: string,
    poner: Partial<DatosEmisor>,
    quitar: readonly string[],
  ): Promise<void> {
    const valores: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(normalizar({ ...poner }))) {
      if (v !== undefined && ESCRIBIBLES.has(k)) valores[k] = v;
    }
    for (const c of quitar) if (ESCRIBIBLES.has(c) && !NO_QUITABLES.has(c)) valores[c] = null;
    if (Object.keys(valores).length === 0) return;
    const empresa = empresaParaConsulta();
    // Solo si el emisor sigue siendo de ese NIT.
    await this.pg.tenantTx((tx) =>
      tx
        .update(fiscalEmitters)
        .set(valores)
        .where(
          and(
            eq(fiscalEmitters.businessId, empresa),
            eq(fiscalEmitters.id, id),
            eq(fiscalEmitters.nitNorm, nitNorm),
          ),
        ),
    );
  }
}
