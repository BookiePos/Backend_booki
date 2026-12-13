import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type {
  SaldoFavorClienteData,
  SaldoFavorMovimientoData,
  TipoMovimientoSaldoFavor,
} from '../../domain/saldo-favor-registros';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import type {
  NuevoMovimientoSaldoFavor,
  SaldoFavorClienteRepository,
  SaldoFavorMovimientoRepository,
} from '../../domain/repositories/saldo-favor.repository';
import {
  SaldoFavorCliente,
  SaldoFavorClienteDocument,
  SaldoFavorMovimiento,
  SaldoFavorMovimientoDocument,
} from '../schemas/saldo-favor.schema';
import { aPlano, esClaveDuplicada, idValido, oid } from './plano';

const planoCliente = (doc: SaldoFavorClienteDocument): SaldoFavorClienteData => aPlano<SaldoFavorClienteData>(doc);
const planoMovimiento = (doc: SaldoFavorMovimientoDocument): SaldoFavorMovimientoData =>
  aPlano<SaldoFavorMovimientoData>(doc);

/** Saldo a favor por cliente sobre Mongo. `$inc` y marca van en la misma escritura. */
@Injectable()
export class SaldoFavorClienteMongoRepository implements SaldoFavorClienteRepository {
  constructor(@InjectModel(SaldoFavorCliente.name) private readonly saldos: Model<SaldoFavorClienteDocument>) {}

  async buscarPorCliente(customerId: string): Promise<SaldoFavorClienteData | null> {
    if (!idValido(customerId)) return null;
    const doc = await this.saldos.findOne({ customerId: oid(customerId) }).exec();
    return doc ? planoCliente(doc) : null;
  }

  async listar(): Promise<SaldoFavorClienteData[]> {
    const docs = await this.saldos.find({}).sort({ saldo: -1 }).exec();
    return docs.map(planoCliente);
  }

  async descontar(customerId: string, movimientoId: string, monto: number): Promise<boolean> {
    const hecho = await this.saldos
      .findOneAndUpdate(
        { customerId: oid(customerId), aplicados: { $ne: oid(movimientoId) }, saldo: { $gte: monto } },
        { $inc: { saldo: -monto }, $addToSet: { aplicados: oid(movimientoId) } },
        { new: true },
      )
      .exec();
    return hecho !== null;
  }

  async sumar(customerId: string, movimientoId: string, monto: number, nombre?: string): Promise<void> {
    const sinMarca = { customerId: oid(customerId), aplicados: { $ne: oid(movimientoId) } };
    const marca = { $addToSet: { aplicados: oid(movimientoId) } };
    try {
      await this.saldos
        .findOneAndUpdate(
          sinMarca,
          { $inc: { saldo: monto }, ...marca, ...(nombre ? { $set: { customerName: nombre } } : {}) },
          { upsert: true, new: true },
        )
        .exec();
    } catch (err) {
      // La fila existe y ya tiene la marca: el upsert choca con el índice único del cliente.
      if (esClaveDuplicada(err)) throw new ClaveDuplicadaError('saldo_del_cliente');
      throw err;
    }
  }

  async estaMarcado(customerId: string, movimientoId: string): Promise<boolean> {
    const fila = await this.saldos
      .findOne({ customerId: oid(customerId), aplicados: oid(movimientoId) })
      .exec();
    return !!fila;
  }

  async deshacer(customerId: string, movimientoId: string, delta: number): Promise<void> {
    await this.saldos
      .findOneAndUpdate(
        { customerId: oid(customerId), aplicados: oid(movimientoId) },
        { $inc: { saldo: delta }, $pull: { aplicados: oid(movimientoId) } },
        { new: true },
      )
      .exec();
  }

  async listarConMarcas(limite: number): Promise<SaldoFavorClienteData[]> {
    const docs = await this.saldos.find({ 'aplicados.0': { $exists: true } }).limit(limite).exec();
    return docs.map(planoCliente);
  }

  async quitarMarcas(id: string, movimientoIds: readonly string[]): Promise<void> {
    await this.saldos
      .updateOne({ _id: oid(id) }, { $pull: { aplicados: { $in: movimientoIds.map(oid) } } })
      .exec();
  }
}

/** Auxiliar del saldo a favor sobre Mongo. El índice único (origen, tipo) hace idempotente la reserva. */
@Injectable()
export class SaldoFavorMovimientoMongoRepository implements SaldoFavorMovimientoRepository {
  constructor(
    @InjectModel(SaldoFavorMovimiento.name) private readonly movimientos: Model<SaldoFavorMovimientoDocument>,
  ) {}

  async reservar(datos: NuevoMovimientoSaldoFavor): Promise<SaldoFavorMovimientoData | null> {
    try {
      const doc = await this.movimientos.create({
        ...datos,
        customerId: datos.customerId ? oid(datos.customerId) : null,
        sedeId: datos.sedeId ? oid(datos.sedeId) : undefined,
      });
      return planoMovimiento(doc);
    } catch (err) {
      if (esClaveDuplicada(err)) return null;
      throw err;
    }
  }

  async buscarPorOrigen(
    sourceType: string,
    sourceId: string,
    tipo: TipoMovimientoSaldoFavor,
  ): Promise<SaldoFavorMovimientoData | null> {
    const doc = await this.movimientos.findOne({ sourceType, sourceId, tipo }).exec();
    return doc ? planoMovimiento(doc) : null;
  }

  async listarSinAplicar(antesDe: Date, limite: number): Promise<SaldoFavorMovimientoData[]> {
    const docs = await this.movimientos
      .find({ aplicado: false, customerId: { $ne: null }, createdAt: { $lt: antesDe } })
      .sort({ createdAt: 1 })
      .limit(limite)
      .exec();
    return docs.map(planoMovimiento);
  }

  async listarConfirmadosAntesDe(ids: readonly string[], antesDe: Date): Promise<SaldoFavorMovimientoData[]> {
    const docs = await this.movimientos
      .find({ _id: { $in: ids.map(oid) }, aplicado: true, createdAt: { $lt: antesDe } })
      .select('_id')
      .exec();
    return docs.map(planoMovimiento);
  }

  async confirmar(id: string): Promise<void> {
    await this.movimientos.updateOne({ _id: oid(id) }, { $set: { aplicado: true } }).exec();
  }

  async eliminar(id: string): Promise<void> {
    await this.movimientos.deleteOne({ _id: oid(id) }).exec();
  }

  async netoPorCliente(): Promise<{ customerId: string | null; neto: number }[]> {
    const filas = await this.movimientos
      .aggregate<{ _id: Types.ObjectId | null; neto: number }>([
        {
          $group: {
            _id: '$customerId',
            neto: { $sum: { $cond: [{ $eq: ['$tipo', 'consumo'] }, { $multiply: ['$amount', -1] }, '$amount'] } },
          },
        },
      ])
      .exec();
    return filas.map((f) => ({ customerId: f._id ? String(f._id) : null, neto: f.neto }));
  }
}
