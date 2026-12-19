import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ProductoRepository } from '../../domain/repositories/producto.repository';
import type { UnidadDeTrabajo } from '../../domain/repositories/unidad-de-trabajo';
import type { CambiosProducto, NuevoProducto, ProductoData } from '../../domain/producto';
import { Product, ProductDocument } from '../schemas/product.schema';
import { aPlano, oid } from './plano';
import { sesionDe } from './sesion';

/** Referencias a otros documentos: viajan como cadena fuera del repositorio. */
const REFS = ['supplierId', 'categoryId', 'mergedInto', 'variantOf'] as const;

const plano = (doc: ProductDocument): ProductoData => aPlano<ProductoData>(doc, REFS);

/** Las referencias de cadena a ObjectId; `undefined` se queda como está. */
function conObjectIds<T extends Record<string, unknown>>(datos: T): T {
  const copia: Record<string, unknown> = { ...datos };
  for (const campo of REFS) {
    const v = copia[campo];
    if (typeof v === 'string' && v) copia[campo] = new Types.ObjectId(v);
  }
  return copia as T;
}

/** Fichas de inventario sobre Mongo. Las consultas son las que tenía `ProductsService`. */
@Injectable()
export class ProductoMongoRepository implements ProductoRepository {
  constructor(@InjectModel(Product.name) private readonly productos: Model<ProductDocument>) {}

  async listar(filtro: { incluirInactivos: boolean; esEmpaque?: boolean }): Promise<ProductoData[]> {
    const query: Record<string, unknown> = filtro.incluirInactivos ? {} : { active: true };
    // `{ $ne: true }` y no `false`: las fichas viejas no tienen el campo.
    if (filtro.esEmpaque === true) query.isPackaging = true;
    else if (filtro.esEmpaque === false) query.isPackaging = { $ne: true };
    const docs = await this.productos.find(query).sort({ name: 1 }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<ProductoData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.productos.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async buscarPorIds(ids: string[]): Promise<ProductoData[]> {
    const validos = ids.filter((id) => Types.ObjectId.isValid(id));
    if (validos.length === 0) return [];
    const docs = await this.productos.find({ _id: { $in: validos.map(oid) } }).exec();
    return docs.map(plano);
  }

  async buscarPorSkus(skus: string[]): Promise<ProductoData[]> {
    const docs = await this.productos.find({ sku: { $in: skus } }).exec();
    return docs.map(plano);
  }

  async contarSkuAjenos(patron: RegExp): Promise<number> {
    return this.productos.countDocuments({ sku: { $not: patron } }).exec();
  }

  async buscarPorSku(sku: string): Promise<ProductoData | null> {
    const doc = await this.productos.findOne({ sku }).exec();
    return doc ? plano(doc) : null;
  }

  async buscarChoqueDeSku(skus: string[], excluirId?: string): Promise<ProductoData | null> {
    const doc = await this.productos
      .findOne({ sku: { $in: skus }, ...(excluirId ? { _id: { $ne: oid(excluirId) } } : {}) })
      .exec();
    return doc ? plano(doc) : null;
  }

  async listarActivasNoFusionadas(excluirId: string): Promise<ProductoData[]> {
    const docs = await this.productos
      .find({ _id: { $ne: oid(excluirId) }, active: true, mergedInto: { $exists: false } })
      .exec();
    return docs.map(plano);
  }

  async crear(datos: NuevoProducto): Promise<ProductoData> {
    const doc = await this.productos.create(conObjectIds(datos as Record<string, unknown>));
    return plano(doc);
  }

  async actualizar(
    id: string,
    cambios: CambiosProducto,
    unidad?: UnidadDeTrabajo,
  ): Promise<ProductoData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const session = sesionDe(unidad);
    const doc = await this.productos.findById(id).session(session ?? null).exec();
    if (!doc) return null;
    // `set(campo, undefined)` quita el campo, igual que asignarlo en el documento.
    for (const [campo, valor] of Object.entries(conObjectIds(cambios as Record<string, unknown>))) {
      doc.set(campo, valor);
    }
    await doc.save({ session });
    return plano(doc);
  }

  contarConCategoria(categoriaId: string): Promise<number> {
    return this.productos.countDocuments({ categoryId: oid(categoriaId) }).exec();
  }

  async marcarComoEmpaque(ids: string[]): Promise<number> {
    const res = await this.productos
      .updateMany({ _id: { $in: ids.map(oid) }, isPackaging: { $ne: true } }, { $set: { isPackaging: true } })
      .exec();
    return res.modifiedCount ?? 0;
  }

  async eliminar(id: string, unidad?: UnidadDeTrabajo): Promise<void> {
    await this.productos.deleteOne({ _id: oid(id) }, { session: sesionDe(unidad) }).exec();
  }

  async marcarFusionado(id: string, destinoId: string, unidad?: UnidadDeTrabajo): Promise<void> {
    await this.productos
      .updateOne(
        { _id: oid(id) },
        { $set: { active: false, mergedInto: oid(destinoId), mergedAt: new Date() } },
        { session: sesionDe(unidad) },
      )
      .exec();
  }

  async fijarCampos(id: string, campos: CambiosProducto, unidad?: UnidadDeTrabajo): Promise<void> {
    await this.productos
      .updateOne({ _id: oid(id) }, { $set: conObjectIds(campos as Record<string, unknown>) }, { session: sesionDe(unidad) })
      .exec();
  }
}
