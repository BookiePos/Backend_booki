import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { VentaDelTurno } from '../../domain/caja';
import type { VentasDelTurnoRepository } from '../../domain/repositories/ventas-del-turno.repository';
import { Sale, SaleDocument } from '../../../sales/infrastructure/schemas/sale.schema';
import { Order, OrderDocument } from '../../../sales/infrastructure/schemas/order.schema';

/**
 * Lectura de ventas y cuentas abiertas sobre Mongo, para el arqueo. Son
 * colecciones de `sales`: caja solo las lee.
 */
@Injectable()
export class VentasDelTurnoMongoRepository implements VentasDelTurnoRepository {
  constructor(
    @InjectModel(Sale.name) private readonly sales: Model<SaleDocument>,
    @InjectModel(Order.name) private readonly orders: Model<OrderDocument>,
  ) {}

  async completadas(sesionId: string): Promise<VentaDelTurno[]> {
    const docs = await this.sales
      .find({ cajaSessionId: new Types.ObjectId(sesionId), status: 'completed' })
      .exec();
    return docs.map((d) => d.toObject() as unknown as VentaDelTurno);
  }

  contarCuentasAbiertas(sedeId: string): Promise<number> {
    return this.orders.countDocuments({ sedeId: new Types.ObjectId(sedeId), status: 'open' }).exec();
  }
}
