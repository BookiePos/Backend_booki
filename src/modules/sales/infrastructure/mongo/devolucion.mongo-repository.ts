import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { DevolucionData } from '../../domain/devolucion';
import { FILTRO_RETORNO_POR_CONTAR, FILTRO_RETORNO_SIN_NOTA } from '../../domain/notas-pendientes';
import type {
  CambiosDevolucion,
  DevolucionRepository,
  NuevaDevolucion,
} from '../../domain/repositories/devolucion.repository';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import { ESTADOS_ABIERTOS } from '../../domain/sale-return';
import { SaleReturn, SaleReturnDocument } from '../schemas/sale-return.schema';
import { aPlano, conObjectIds, esClaveDuplicada, idValido, oid } from './plano';

/** Referencias de la devolución que se guardan como ObjectId (el esquema las deja Mixed). */
const REFS_DEVOLUCION = ['saleId', 'sedeId', 'customerId', 'lines.productId', 'components.productId'] as const;

const plano = (doc: SaleReturnDocument): DevolucionData => aPlano<DevolucionData>(doc);

/**
 * Devoluciones y rebajas sobre Mongo (`sale_returns`). Las consultas y los
 * candados por condición son los de `SaleReturnsService`; el índice único
 * parcial (saleId, idempotencyKey) hace idempotente el registro.
 */
@Injectable()
export class DevolucionMongoRepository implements DevolucionRepository {
  constructor(@InjectModel(SaleReturn.name) private readonly devoluciones: Model<SaleReturnDocument>) {}

  async crear(datos: NuevaDevolucion): Promise<DevolucionData> {
    try {
      const doc = await this.devoluciones.create(conObjectIds(datos, REFS_DEVOLUCION) as never);
      return plano(doc);
    } catch (err) {
      if (esClaveDuplicada(err)) throw new ClaveDuplicadaError('llave_de_devolucion');
      throw err;
    }
  }

  async buscarPorId(id: string): Promise<DevolucionData | null> {
    if (!idValido(id)) return null;
    const doc = await this.devoluciones.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async buscarPorLlave(ventaId: string, llave: string): Promise<DevolucionData | null> {
    const doc = await this.devoluciones.findOne({ saleId: oid(ventaId), idempotencyKey: llave }).exec();
    return doc ? plano(doc) : null;
  }

  async listarDeVenta(ventaId: string): Promise<DevolucionData[]> {
    const docs = await this.devoluciones.find({ saleId: oid(ventaId) }).sort({ createdAt: -1 }).exec();
    return docs.map(plano);
  }

  async todasDeVenta(ventaId: string): Promise<DevolucionData[]> {
    const docs = await this.devoluciones.find({ saleId: oid(ventaId) }).exec();
    return docs.map(plano);
  }

  contarDeVenta(ventaId: string): Promise<number> {
    return this.devoluciones.countDocuments({ saleId: oid(ventaId) }).exec();
  }

  async actualizar(id: string, cambios: CambiosDevolucion): Promise<void> {
    const set: Record<string, unknown> = {};
    const unset: Record<string, ''> = {};
    for (const [campo, valor] of Object.entries(cambios)) {
      if (valor === undefined) unset[campo] = '';
      else if (campo === 'customerId') set[campo] = oid(valor as string);
      else set[campo] = valor;
    }
    await this.devoluciones
      .updateOne(
        { _id: oid(id) },
        { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      )
      .exec();
  }

  async eliminar(id: string): Promise<void> {
    await this.devoluciones.deleteOne({ _id: oid(id) }).exec();
  }

  async tomarTurno(id: string, hasta: Date, ahora: Date): Promise<DevolucionData | null> {
    const doc = await this.devoluciones
      .findOneAndUpdate(
        {
          _id: oid(id),
          estado: { $in: ESTADOS_ABIERTOS },
          $or: [{ procesandoHasta: null }, { procesandoHasta: { $lt: ahora } }],
        },
        { $set: { procesandoHasta: hasta } },
        { new: true },
      )
      .exec();
    return doc ? plano(doc) : null;
  }

  async soltarTurno(id: string, turno: Date): Promise<void> {
    await this.devoluciones
      .updateOne({ _id: oid(id), procesandoHasta: turno }, { $set: { procesandoHasta: null } })
      .exec();
  }

  async listarAbiertas(
    sedeIds: readonly string[] | null,
    pagina: number,
    limite: number,
  ): Promise<{ items: DevolucionData[]; total: number }> {
    const filtro: Record<string, unknown> = { estado: { $in: ESTADOS_ABIERTOS } };
    if (sedeIds) filtro.sedeId = { $in: sedeIds.map(oid) };
    const [docs, total] = await Promise.all([
      this.devoluciones
        .find(filtro)
        .sort({ createdAt: 1 })
        .skip((pagina - 1) * limite)
        .limit(limite)
        .exec(),
      this.devoluciones.countDocuments(filtro).exec(),
    ]);
    return { items: docs.map(plano), total };
  }

  async listarVaradas(antesDe: Date, ahora: Date, limite: number): Promise<DevolucionData[]> {
    const docs = await this.devoluciones
      .find({
        estado: 'en_curso',
        createdAt: { $lt: antesDe },
        $or: [{ procesandoHasta: null }, { procesandoHasta: { $lt: ahora } }],
      })
      .sort({ createdAt: 1 })
      .limit(limite)
      .exec();
    return docs.map(plano);
  }

  async contarSinNotaPorVenta(ventaIds: readonly string[]): Promise<Map<string, number>> {
    const registros = await this.devoluciones
      .find({ saleId: { $in: ventaIds.map(oid) }, ...FILTRO_RETORNO_POR_CONTAR })
      .select({ saleId: 1 })
      .lean()
      .exec();
    const cuenta = new Map<string, number>();
    for (const r of registros as unknown as { saleId: unknown }[]) {
      cuenta.set(String(r.saleId), (cuenta.get(String(r.saleId)) ?? 0) + 1);
    }
    return cuenta;
  }

  async listarSinNota(ventaId: string): Promise<DevolucionData[]> {
    const docs = await this.devoluciones
      .find({ saleId: oid(ventaId), ...FILTRO_RETORNO_SIN_NOTA })
      .sort({ createdAt: 1, _id: 1 })
      .exec();
    return docs.map(plano);
  }
}
