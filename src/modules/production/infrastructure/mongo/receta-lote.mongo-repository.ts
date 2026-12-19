import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Query } from 'mongoose';
import type {
  CambiosRecetaLote,
  NuevaRecetaLote,
  RecetaLineaNueva,
  RecetaLoteData,
} from '../../domain/produccion';
import type { RecetaLoteRepository } from '../../domain/repositories/receta-lote.repository';
import { Product } from '../../../inventory/infrastructure/schemas/product.schema';
import { BillOfMaterials, BillOfMaterialsDocument } from '../schemas/bill-of-materials.schema';
import { aPlano, idValido, oid } from './plano';

const plano = (doc: BillOfMaterialsDocument): RecetaLoteData => aPlano<RecetaLoteData>(doc);

/**
 * Las referencias se guardan como ObjectId: con Mongoose 9 los
 * `@Prop({ type: Types.ObjectId })` quedan Mixed y NO convierten cadenas, y
 * los filtros (`productId: oid(...)`) y el `populate` buscan ObjectId.
 */
const lineas = (ls: RecetaLineaNueva[]) =>
  ls.map((l) => ({ productId: oid(l.productId), qty: l.qty, note: l.note }));

/** Recetas de lote sobre Mongo (`bom_recipes`). */
@Injectable()
export class RecetaLoteMongoRepository implements RecetaLoteRepository {
  constructor(
    @InjectModel(BillOfMaterials.name) private readonly recetas: Model<BillOfMaterialsDocument>,
    // Modelo referenciado por `populate`. Va EXPLÍCITO en cada populate porque
    // los modelos se compilan de forma perezosa sobre la base de cada empresa:
    // si el referenciado todavía no lo estaba, mongoose lanzaba
    // MissingSchemaError y la pantalla salía en 500 hasta que otra petición lo
    // compilara.
    @InjectModel(Product.name) private readonly productModel: Model<unknown>,
  ) {}

  /** Terminado e insumos resueltos. */
  private conRefs<Q extends Query<unknown, BillOfMaterialsDocument>>(q: Q): Q {
    return q
      .populate({
        path: 'productId',
        select: 'sku name unit itemType perishable cost active',
        model: this.productModel,
      })
      .populate({
        path: 'lines.productId',
        select: 'sku name unit cost active',
        model: this.productModel,
      }) as Q;
  }

  async listarConRefs(incluirInactivas: boolean): Promise<RecetaLoteData[]> {
    const docs = await this.conRefs(this.recetas.find(incluirInactivas ? {} : { active: true }))
      .sort({ name: 1 })
      .exec();
    return (docs as BillOfMaterialsDocument[]).map(plano);
  }

  async buscarConRefs(id: string): Promise<RecetaLoteData | null> {
    if (!idValido(id)) return null;
    const doc = await this.conRefs(this.recetas.findById(id)).exec();
    return doc ? plano(doc as BillOfMaterialsDocument) : null;
  }

  async buscarPorId(id: string): Promise<RecetaLoteData | null> {
    if (!idValido(id)) return null;
    const doc = await this.recetas.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async buscarVigentePorProducto(productId: string): Promise<RecetaLoteData | null> {
    if (!idValido(productId)) return null;
    const doc = await this.recetas.findOne({ productId: oid(productId), active: true }).exec();
    return doc ? plano(doc) : null;
  }

  async existeParaProducto(productId: string): Promise<boolean> {
    if (!idValido(productId)) return false;
    return Boolean(await this.recetas.exists({ productId: oid(productId) }).exec());
  }

  async crear(nueva: NuevaRecetaLote): Promise<RecetaLoteData> {
    const doc = await this.recetas.create({
      ...nueva,
      productId: oid(nueva.productId),
      lines: lineas(nueva.lines),
    });
    return plano(doc);
  }

  async actualizar(id: string, cambios: CambiosRecetaLote): Promise<RecetaLoteData | null> {
    if (!idValido(id)) return null;
    const doc = await this.recetas.findById(id).exec();
    if (!doc) return null;
    if (cambios.name !== undefined) doc.name = cambios.name;
    if (cambios.outputQty !== undefined) doc.outputQty = cambios.outputQty;
    if (cambios.extraCost !== undefined) doc.extraCost = cambios.extraCost;
    if (cambios.packagingCost !== undefined) doc.packagingCost = cambios.packagingCost;
    if (cambios.note !== undefined) doc.note = cambios.note;
    if (cambios.active !== undefined) doc.active = cambios.active;
    if (cambios.lines) doc.lines = lineas(cambios.lines) as unknown as typeof doc.lines;
    await doc.save();
    return plano(doc);
  }

  async eliminar(id: string): Promise<void> {
    if (!idValido(id)) return;
    await this.recetas.deleteOne({ _id: oid(id) }).exec();
  }
}
