import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Sale } from '../../../sales/infrastructure/schemas/sale.schema';
import type { VentaData } from '../../../sales/domain/venta';
import type { DeliveryStatus } from '../../domain/delivery.constants';
import type { CambiosEntrega, DomicilioRepository } from '../../domain/repositories/domicilio.repository';
import { aPlano, idValido, oid } from './plano';

const plano = (doc: { toObject(): unknown }): VentaData => aPlano<VentaData>(doc);

/** Seguimiento de domicilios sobre la colección de ventas. */
@Injectable()
export class DomicilioMongoRepository implements DomicilioRepository {
  constructor(@InjectModel(Sale.name) private readonly saleModel: Model<Sale>) {}

  async listarDelRango(
    filtro: { sedeId: string; desde: Date; hasta: Date; estado?: DeliveryStatus },
    limite: number,
  ): Promise<VentaData[]> {
    const consulta: Record<string, unknown> = {
      sedeId: oid(filtro.sedeId),
      orderType: 'domicilio',
      status: { $ne: 'void' },
      createdAt: { $gte: filtro.desde, $lte: filtro.hasta },
    };
    if (filtro.estado) consulta['delivery.status'] = filtro.estado;
    const docs = await this.saleModel.find(consulta).sort({ createdAt: 1 }).limit(limite).exec();
    return docs.map(plano);
  }

  async buscarVenta(id: string): Promise<VentaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.saleModel.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async actualizarEntrega(id: string, cambios: CambiosEntrega): Promise<VentaData | null> {
    if (!idValido(id)) return null;
    const venta = await this.saleModel.findById(id).exec();
    if (!venta || !venta.delivery) return null;
    // Campo a campo sobre el documento: lo demás del bloque (zoneId como
    // ObjectId, tarifa, dirección) queda como estaba.
    const entrega = venta.delivery as unknown as Record<string, unknown>;
    for (const [campo, valor] of Object.entries(cambios)) {
      if (valor === undefined) continue;
      entrega[campo] = valor === null ? undefined : valor;
    }
    venta.markModified('delivery');
    await venta.save();
    return plano(venta);
  }
}
