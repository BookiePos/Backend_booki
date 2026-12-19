import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  CambiosFactura,
  FacturaEscaneadaData,
  HistorialData,
  NuevaFacturaEscaneada,
} from '../../domain/factura-escaneada';
import type { InvoiceScanStatus } from '../../domain/invoice-scan.constants';
import type { FacturaEscaneadaRepository } from '../../domain/repositories/factura-escaneada.repository';
import { InvoiceScan, InvoiceScanDocument } from '../schemas/invoice-scan.schema';
import { aPlano, conObjectIds, idValido, oid } from './plano';

const plano = (doc: InvoiceScanDocument): FacturaEscaneadaData => aPlano<FacturaEscaneadaData>(doc);

/**
 * Rutas que son referencias y el esquema deja Mixed (con Mongoose 9
 * `@Prop({ type: Types.ObjectId })` NO convierte cadenas): se guardan como
 * ObjectId, igual que las guardaba el servicio, para que los filtros con
 * `oid(...)` las encuentren.
 */
const REFS = [
  'supplierId',
  'sedeId',
  'uploaderSedeIds',
  'lineDecisions.productId',
  'lineDecisions.categoryId',
  'lineDecisions.newProduct.categoryId',
  'appliedTo.supplierId',
  'appliedTo.purchaseOrderId',
  'appliedTo.payableId',
  'appliedTo.expenseIds',
  'appliedTo.createdProductIds',
] as const;

/** Filtro de las facturas SIN sede que ve quien está limitado a sedes. */
function sinSedeVisible(sedeIds: readonly string[]) {
  return {
    sedeId: null,
    $or: [{ uploaderSedeIds: { $exists: false } }, { uploaderSedeIds: { $in: sedeIds.map(oid) } }],
  };
}

/** Facturas escaneadas sobre Mongo (`invoice_scans`). */
@Injectable()
export class FacturaEscaneadaMongoRepository implements FacturaEscaneadaRepository {
  constructor(@InjectModel(InvoiceScan.name) private readonly scans: Model<InvoiceScanDocument>) {}

  async crear(datos: NuevaFacturaEscaneada): Promise<FacturaEscaneadaData> {
    return plano(await this.scans.create(conObjectIds(datos, REFS)));
  }

  async buscarPorId(id: string): Promise<FacturaEscaneadaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.scans.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async listar(filtro: {
    status?: InvoiceScanStatus;
    sedeIds: readonly string[] | null;
  }): Promise<FacturaEscaneadaData[]> {
    const query: Record<string, unknown> = filtro.status ? { status: filtro.status } : {};
    if (filtro.sedeIds) {
      query.$or = [{ sedeId: { $in: filtro.sedeIds.map(oid) } }, sinSedeVisible(filtro.sedeIds)];
    }
    const docs = await this.scans.find(query).sort({ createdAt: -1 }).limit(200).exec();
    return docs.map(plano);
  }

  async buscarHermana(
    de: Pick<FacturaEscaneadaData, 'id' | 'supplierDocNumber' | 'invoiceNumber' | 'sedeId'>,
    sedeIds: readonly string[] | null,
  ): Promise<FacturaEscaneadaData | null> {
    const filtro: Record<string, unknown> = {
      _id: { $ne: oid(de.id) },
      supplierDocNumber: de.supplierDocNumber,
      invoiceNumber: de.invoiceNumber,
      status: { $in: ['uploaded', 'extracted', 'failed'] },
    };
    if (sedeIds) {
      filtro.$or = [...(de.sedeId ? [{ sedeId: oid(de.sedeId) }] : []), sinSedeVisible(sedeIds)];
    }
    const doc = await this.scans.findOne(filtro).sort({ createdAt: 1 }).exec();
    return doc ? plano(doc) : null;
  }

  async actualizar(id: string, cambios: CambiosFactura, historial: readonly HistorialData[] = []): Promise<void> {
    if (!idValido(id)) return;
    const doc = await this.scans.findById(id).exec();
    if (!doc) return;
    const datos = conObjectIds(cambios, REFS) as Record<string, unknown>;
    for (const [campo, valor] of Object.entries(datos)) {
      doc.set(campo, valor);
      // `draft` es Mixed: sin la marca, un cambio interno no se guardaría.
      if (campo === 'draft') doc.markModified('draft');
    }
    for (const entrada of historial) doc.history.push(entrada);
    await doc.save();
  }

  async sumarLecturas(id: string, delta: number): Promise<number | undefined> {
    const doc = await this.scans
      .findOneAndUpdate({ _id: id }, { $inc: { extractions: delta } }, { new: true })
      .exec();
    return doc?.extractions;
  }

  async fijarLecturas(id: string, lecturas: number): Promise<void> {
    await this.scans.updateOne({ _id: id }, { $set: { extractions: lecturas } }).exec();
  }

  async eliminar(id: string): Promise<void> {
    await this.scans.deleteOne({ _id: oid(id) }).exec();
  }
}
