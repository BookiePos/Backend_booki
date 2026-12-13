import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { CategoriaProductoRepository } from '../../domain/repositories/categoria-producto.repository';
import type { CategoriaProductoData } from '../../domain/producto';
import {
  ProductCategory,
  ProductCategoryDocument,
} from '../schemas/product-category.schema';
import { aPlano, oid } from './plano';

const plano = (doc: ProductCategoryDocument): CategoriaProductoData =>
  aPlano<CategoriaProductoData>(doc);

/** Categorías de inventario sobre Mongo. Las consultas son las que tenía `ProductsService`. */
@Injectable()
export class CategoriaProductoMongoRepository implements CategoriaProductoRepository {
  constructor(
    @InjectModel(ProductCategory.name)
    private readonly categorias: Model<ProductCategoryDocument>,
  ) {}

  async listarActivas(): Promise<CategoriaProductoData[]> {
    const docs = await this.categorias.find({ active: true }).sort({ name: 1 }).exec();
    return docs.map(plano);
  }

  async listarTodas(): Promise<CategoriaProductoData[]> {
    const docs = await this.categorias.find().exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<CategoriaProductoData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.categorias.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async buscarPorIds(ids: string[]): Promise<CategoriaProductoData[]> {
    const validos = ids.filter((id) => Types.ObjectId.isValid(id));
    if (validos.length === 0) return [];
    const docs = await this.categorias.find({ _id: { $in: validos.map(oid) } }).exec();
    return docs.map(plano);
  }

  async buscarPorNombre(nombre: string, excluirId?: string): Promise<CategoriaProductoData | null> {
    const doc = await this.categorias
      .findOne({ name: nombre, ...(excluirId ? { _id: { $ne: oid(excluirId) } } : {}) })
      .exec();
    return doc ? plano(doc) : null;
  }

  async crear(nombre: string): Promise<CategoriaProductoData> {
    return plano(await this.categorias.create({ name: nombre }));
  }

  async actualizar(
    id: string,
    cambios: { name?: string; active?: boolean },
  ): Promise<CategoriaProductoData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.categorias.findById(id).exec();
    if (!doc) return null;
    if (cambios.name !== undefined) doc.name = cambios.name;
    if (cambios.active !== undefined) doc.active = cambios.active;
    await doc.save();
    return plano(doc);
  }

  async eliminar(id: string): Promise<void> {
    await this.categorias.deleteOne({ _id: oid(id) }).exec();
  }
}
