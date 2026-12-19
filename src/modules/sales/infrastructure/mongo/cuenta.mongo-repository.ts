import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { CuentaData } from '../../domain/cuenta';
import type { OrderStatus } from '../../domain/order.constants';
import type {
  CambiosCuenta,
  CuentaRepository,
  NuevaCuenta,
} from '../../domain/repositories/cuenta.repository';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import { Order, OrderDocument } from '../schemas/order.schema';
import { aPlano, conObjectIds, esClaveDuplicada, idValido, oid } from './plano';

/** Referencias de la cuenta que se guardan como ObjectId (el esquema las deja Mixed). */
const REFS_CUENTA = ['sedeId', 'saleId', 'restaurantOrderId', 'lines.productId'] as const;

const plano = (doc: OrderDocument): CuentaData => aPlano<CuentaData>(doc);

/** Cuentas abiertas sobre Mongo. Las consultas son las que tenía `OrdersService`. */
@Injectable()
export class CuentaMongoRepository implements CuentaRepository {
  constructor(@InjectModel(Order.name) private readonly cuentas: Model<OrderDocument>) {}

  async crear(datos: NuevaCuenta): Promise<CuentaData> {
    try {
      const doc = await this.cuentas.create(conObjectIds(datos, REFS_CUENTA) as never);
      return plano(doc);
    } catch (err) {
      if (esClaveDuplicada(err)) throw new ClaveDuplicadaError('numero_de_cuenta');
      throw err;
    }
  }

  async buscarPorId(id: string): Promise<CuentaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.cuentas.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async listarPorSede(sedeId: string, status: OrderStatus): Promise<CuentaData[]> {
    const docs = await this.cuentas.find({ sedeId: oid(sedeId), status }).sort({ updatedAt: -1 }).exec();
    return docs.map(plano);
  }

  async actualizar(id: string, cambios: CambiosCuenta): Promise<CuentaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.cuentas.findById(id).exec();
    if (!doc) return null;
    // `set(campo, undefined)` quita el campo, igual que asignarlo en el documento.
    for (const [campo, valor] of Object.entries(conObjectIds(cambios, REFS_CUENTA))) doc.set(campo, valor);
    await doc.save();
    return plano(doc);
  }

  async tomarCobro(
    id: string,
    secuenciaLeida: number,
    pagadoDespues: readonly number[],
    cierreEn?: Date,
  ): Promise<CuentaData | null> {
    const cambios: Record<string, unknown> = { paymentSeq: secuenciaLeida + 1 };
    pagadoDespues.forEach((q, i) => {
      cambios[`lines.${i}.paidQty`] = q;
    });
    if (cierreEn) {
      cambios.status = 'closed';
      cambios.closedAt = cierreEn;
    }
    const doc = await this.cuentas
      .findOneAndUpdate(
        { _id: oid(id), status: 'open', paymentSeq: secuenciaLeida },
        { $set: cambios },
        { new: true },
      )
      .exec();
    return doc ? plano(doc) : null;
  }

  async devolverCobro(id: string, pagadoAntes: readonly number[]): Promise<void> {
    const revertir: Record<string, unknown> = {};
    pagadoAntes.forEach((q, i) => {
      revertir[`lines.${i}.paidQty`] = q;
    });
    revertir.status = 'open';
    await this.cuentas
      .updateOne({ _id: oid(id) }, { $set: revertir, $unset: { closedAt: '' } })
      .exec();
  }

  async enlazarVenta(id: string, ventaId: string): Promise<void> {
    await this.cuentas
      .updateOne({ _id: oid(id) }, { $set: { saleId: oid(ventaId) }, $push: { saleIds: oid(ventaId) } })
      .exec();
  }
}
