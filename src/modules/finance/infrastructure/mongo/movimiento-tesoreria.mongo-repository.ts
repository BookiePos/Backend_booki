import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  MovimientoParaSaldo,
  MovimientoTesoreriaData,
  NuevoMovimientoTesoreria,
} from '../../domain/finanzas';
import type { MovementSource } from '../../domain/finance.constants';
import type { MovimientoTesoreriaRepository } from '../../domain/repositories/movimiento-tesoreria.repository';
import { FinanceMovement, FinanceMovementDocument } from '../schemas/finance-movement.schema';
import { aPlano, conDuplicado, filtroFechas, oid, oids } from './plano';

const REFS = ['accountId', 'sedeId', 'categoryId'] as const;
const plano = (doc: FinanceMovementDocument): MovimientoTesoreriaData =>
  aPlano<MovimientoTesoreriaData>(doc, REFS);

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Movimientos de tesorería sobre Mongo (`finance_movements`). El índice único
 * parcial (sourceType, sourceId) con `auto: true` hace idempotente el
 * auto-posteo: un solo movimiento automático por operación origen.
 */
@Injectable()
export class MovimientoTesoreriaMongoRepository implements MovimientoTesoreriaRepository {
  constructor(
    @InjectModel(FinanceMovement.name) private readonly movimientos: Model<FinanceMovementDocument>,
  ) {}

  async listarDeCuenta(
    cuentaId: string,
    rango: { desde?: string; hasta?: string },
  ): Promise<MovimientoTesoreriaData[]> {
    const filtro: Record<string, unknown> = { accountId: oid(cuentaId) };
    const fechas = filtroFechas(rango.desde, rango.hasta);
    if (fechas) filtro.date = fechas;
    const docs = await this.movimientos.find(filtro).sort({ date: -1, createdAt: -1 }).exec();
    return docs.map(plano);
  }

  async resumenDeCuenta(cuentaId: string): Promise<MovimientoParaSaldo[]> {
    const docs = await this.movimientos
      .find({ accountId: oid(cuentaId) })
      .select('direction amount reconciled')
      .exec();
    return docs.map((d) => ({ direction: d.direction, amount: d.amount, reconciled: d.reconciled }));
  }

  async crear(nuevo: NuevoMovimientoTesoreria): Promise<MovimientoTesoreriaData> {
    const doc = await conDuplicado(() =>
      this.movimientos.create({
        ...nuevo,
        accountId: oid(nuevo.accountId),
        sedeId: nuevo.sedeId ? oid(nuevo.sedeId) : null,
        categoryId: nuevo.categoryId ? oid(nuevo.categoryId) : undefined,
      }),
    );
    return plano(doc);
  }

  async fijarConciliados(cuentaId: string, ids: readonly string[]): Promise<void> {
    const cuenta = oid(cuentaId);
    const conciliados = oids(ids);
    await this.movimientos
      .updateMany({ accountId: cuenta, _id: { $in: conciliados } }, { $set: { reconciled: true } })
      .exec();
    await this.movimientos
      .updateMany({ accountId: cuenta, _id: { $nin: conciliados } }, { $set: { reconciled: false } })
      .exec();
  }

  async eliminarAutomaticos(
    tipoOrigen: MovementSource,
    origenIds: readonly string[],
    opciones: { conDerivados: boolean },
  ): Promise<void> {
    const ids = [...origenIds];
    // Una venta con canales (ítem 6.4) deja movimientos `<ventaId>:<canal>...`.
    const filtroOrigen = opciones.conDerivados
      ? {
          $or: [
            { sourceId: { $in: ids } },
            { sourceId: { $regex: `^(${ids.map(escapeRegex).join('|')}):` } },
          ],
        }
      : { sourceId: { $in: ids } };
    await this.movimientos.deleteMany({ sourceType: tipoOrigen, ...filtroOrigen, auto: true }).exec();
  }
}
