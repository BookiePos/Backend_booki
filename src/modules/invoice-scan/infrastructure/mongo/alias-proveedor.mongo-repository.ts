import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { AliasProveedorData, NuevoAliasProveedor } from '../../domain/factura-escaneada';
import type { AliasProveedorRepository } from '../../domain/repositories/alias-proveedor.repository';
import { SupplierItemAlias, SupplierItemAliasDocument } from '../schemas/supplier-item-alias.schema';
import { aPlano, idValido, oid } from './plano';

const plano = (doc: SupplierItemAliasDocument): AliasProveedorData => aPlano<AliasProveedorData>(doc);

/**
 * Nombres de proveedor sobre Mongo (`supplier_item_aliases`). El proveedor y el
 * producto se guardan como ObjectId (el esquema no convierte cadenas).
 */
@Injectable()
export class AliasProveedorMongoRepository implements AliasProveedorRepository {
  constructor(
    @InjectModel(SupplierItemAlias.name) private readonly aliases: Model<SupplierItemAliasDocument>,
  ) {}

  async registrar(datos: {
    supplierId: string;
    rawText: string;
    textoOriginal: string;
    productId: string;
    contenido?: number;
  }): Promise<void> {
    const set: Record<string, unknown> = { productId: oid(datos.productId), lastUsedAt: new Date() };
    // Solo se guarda un contenido confirmado: un renglón sin contenido no
    // borra el que ya se había aprendido (pudo venir en unidad de consumo).
    if (datos.contenido && datos.contenido > 0) set.contenido = datos.contenido;
    await this.aliases
      .updateOne(
        { supplierId: oid(datos.supplierId), rawText: datos.rawText },
        { $set: set, $setOnInsert: { textoOriginal: datos.textoOriginal }, $inc: { hits: 1 } },
        { upsert: true },
      )
      .exec();
  }

  async listar(filtro: { productId?: string; supplierId?: string }): Promise<AliasProveedorData[]> {
    const query: Record<string, unknown> = {};
    if (filtro.productId) query.productId = oid(filtro.productId);
    if (filtro.supplierId) query.supplierId = oid(filtro.supplierId);
    const docs = await this.aliases.find(query).sort({ lastUsedAt: -1, updatedAt: -1 }).limit(500).exec();
    return docs.map(plano);
  }

  async listarDeProveedor(supplierId: string): Promise<AliasProveedorData[]> {
    if (!idValido(supplierId)) return [];
    const docs = await this.aliases.find({ supplierId: oid(supplierId) }).exec();
    return docs.map(plano);
  }

  async buscarPorProveedorYTexto(supplierId: string, rawText: string): Promise<AliasProveedorData | null> {
    const doc = await this.aliases.findOne({ supplierId: oid(supplierId), rawText }).exec();
    return doc ? plano(doc) : null;
  }

  async crear(datos: NuevoAliasProveedor): Promise<AliasProveedorData> {
    const doc = await this.aliases.create({
      supplierId: oid(datos.supplierId),
      rawText: datos.rawText,
      textoOriginal: datos.textoOriginal,
      productId: oid(datos.productId),
      contenido: datos.contenido,
      hits: 0,
    });
    return plano(doc);
  }

  async actualizar(id: string, cambios: { productId?: string; contenido?: number | null }): Promise<boolean> {
    if (!idValido(id)) return false;
    const fila = await this.aliases.findById(id).exec();
    if (!fila) return false;
    if (cambios.productId) fila.productId = oid(cambios.productId);
    if (cambios.contenido !== undefined) fila.contenido = cambios.contenido ?? undefined;
    await fila.save();
    return true;
  }

  async eliminar(id: string): Promise<boolean> {
    if (!idValido(id)) return false;
    const r = await this.aliases.deleteOne({ _id: oid(id) }).exec();
    return r.deletedCount > 0;
  }
}
