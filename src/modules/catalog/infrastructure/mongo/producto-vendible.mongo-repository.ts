import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Query } from 'mongoose';
import type {
  CambiosProductoVendible,
  LineaRecetaNueva,
  NuevoProductoVendible,
  ProductoVendibleData,
} from '../../domain/producto-vendible';
import type { ProductoVendibleRepository } from '../../domain/repositories/producto-vendible.repository';
import { Product } from '../../../inventory/infrastructure/schemas/product.schema';
import { ProductCategory } from '../../../inventory/infrastructure/schemas/product-category.schema';
import { CatalogProduct, CatalogProductDocument } from '../schemas/catalog-product.schema';
import { aPlano, idValido, oid } from './plano';

const PRODUCT_POPULATE = 'name sku unit';

const plano = (doc: CatalogProductDocument): ProductoVendibleData => aPlano<ProductoVendibleData>(doc);

/**
 * Las referencias se guardan como ObjectId (el esquema las deja Mixed y no
 * convierte cadenas), igual que antes del repositorio.
 */
const lineas = (ls: LineaRecetaNueva[]) => ls.map((l) => ({ productId: oid(l.productId), qty: l.qty }));

/** Campos que son referencias a otra colección. */
const REFS = new Set(['categoryId', 'inventoryProductId']);

/** Productos vendibles sobre Mongo. */
@Injectable()
export class ProductoVendibleMongoRepository implements ProductoVendibleRepository {
  constructor(
    @InjectModel(CatalogProduct.name) private readonly model: Model<CatalogProductDocument>,
    // Modelos referenciados por `populate`. Se pasan EXPLÍCITOS a populate para
    // que mongoose no dependa de que el modelo por ref ("Product",
    // "ProductCategory") ya esté compilado en la conexión del tenant activo
    // (si no lo estaba, lanzaba MissingSchemaError al entrar directo al POS).
    @InjectModel(Product.name) private readonly productModel: Model<unknown>,
    @InjectModel(ProductCategory.name) private readonly categoryModel: Model<unknown>,
  ) {}

  /** Categoría, ítem de inventario, receta y empaque resueltos. */
  private conRefs<Q extends Query<unknown, CatalogProductDocument>>(q: Q): Q {
    return q
      .populate({ path: 'categoryId', select: 'name', model: this.categoryModel })
      .populate({ path: 'inventoryProductId', select: PRODUCT_POPULATE, model: this.productModel })
      .populate({ path: 'recipe.productId', select: PRODUCT_POPULATE, model: this.productModel })
      .populate({ path: 'packaging.productId', select: PRODUCT_POPULATE, model: this.productModel }) as Q;
  }

  async listarConRefs(incluirInactivos: boolean): Promise<ProductoVendibleData[]> {
    const docs = await this.conRefs(this.model.find(incluirInactivos ? {} : { active: true }))
      .sort({ name: 1 })
      .exec();
    return (docs as CatalogProductDocument[]).map(plano);
  }

  async buscarConRefs(id: string): Promise<ProductoVendibleData | null> {
    if (!idValido(id)) return null;
    const doc = await this.conRefs(this.model.findById(id)).exec();
    return doc ? plano(doc as CatalogProductDocument) : null;
  }

  async buscarPorId(id: string): Promise<ProductoVendibleData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async buscarPorSku(sku: string, excluirId?: string): Promise<ProductoVendibleData | null> {
    const filtro: Record<string, unknown> = { sku };
    if (excluirId) filtro._id = { $ne: oid(excluirId) };
    const doc = await this.model.findOne(filtro).exec();
    return doc ? plano(doc) : null;
  }

  async contarPorSku(patron: RegExp): Promise<number> {
    return this.model.countDocuments({ sku: patron }).exec();
  }

  async contarSkuAjenos(patron: RegExp): Promise<number> {
    return this.model.countDocuments({ sku: { $not: patron } }).exec();
  }

  async listarVendibles(): Promise<ProductoVendibleData[]> {
    const docs = await this.model
      .find({ active: true, salePrice: { $gt: 0 } })
      .populate({ path: 'categoryId', select: 'name', model: this.categoryModel })
      .populate({
        path: 'inventoryProductId',
        select: 'sku barcode variantOf variantAttrs',
        model: this.productModel,
        // Segundo nivel: el producto "padre" que agrupa las variantes. Es lo
        // que permite al POS juntar las quince filas de una camisa en una sola
        // tarjeta con selector de talla, en vez de inundar la rejilla con una
        // tarjeta por combinación.
        populate: {
          path: 'variantOf',
          select: 'name sku variantAxes',
          model: this.productModel,
        },
      })
      .sort({ name: 1 })
      .exec();
    return docs.map(plano);
  }

  async contarPorIds(ids: readonly string[]): Promise<number> {
    const validos = ids.filter(idValido);
    if (validos.length === 0) return 0;
    const found = await this.model.find({ _id: { $in: validos.map(oid) } }).select('_id').exec();
    return found.length;
  }

  async listarActivosResumen(): Promise<{ id: string; name: string; salePrice: number }[]> {
    const docs = await this.model.find({ active: true }).select('_id name salePrice').sort({ name: 1 }).exec();
    return docs.map((p) => ({ id: String(p._id), name: p.name, salePrice: p.salePrice }));
  }

  async listarEmpaques(ids: readonly string[]): Promise<ProductoVendibleData[]> {
    const validos = ids.filter(idValido);
    if (validos.length === 0) return [];
    const docs = await this.model
      .find({ _id: { $in: validos.map(oid) } })
      .select('packaging')
      .populate({ path: 'packaging.productId', select: PRODUCT_POPULATE, model: this.productModel })
      .exec();
    return docs.map(plano);
  }

  async listarConEmpaque(): Promise<ProductoVendibleData[]> {
    const docs = await this.model.find({ 'packaging.0': { $exists: true } }).select('packaging').exec();
    return docs.map(plano);
  }

  async listarPorInventario(productoIds: readonly string[]): Promise<ProductoVendibleData[]> {
    if (productoIds.length === 0) return [];
    const docs = await this.model
      .find({ sourceType: 'inventory', inventoryProductId: { $in: productoIds.map(oid) } })
      .exec();
    return docs.map(plano);
  }

  async buscarAutomaticoDeInventario(productoId: string): Promise<ProductoVendibleData | null> {
    const doc = await this.model
      .findOne({ inventoryProductId: oid(productoId), autoFromInventory: true })
      .exec();
    return doc ? plano(doc) : null;
  }

  async buscarManualDeInventarioOSku(productoId: string, sku: string): Promise<ProductoVendibleData | null> {
    const doc = await this.model
      .findOne({
        autoFromInventory: { $ne: true },
        $or: [{ inventoryProductId: oid(productoId) }, { sku }],
      })
      .exec();
    return doc ? plano(doc) : null;
  }

  async crear(nuevo: NuevoProductoVendible): Promise<ProductoVendibleData> {
    const doc = await this.model.create({
      ...nuevo,
      categoryId: nuevo.categoryId ? oid(nuevo.categoryId) : undefined,
      inventoryProductId: nuevo.inventoryProductId ? oid(nuevo.inventoryProductId) : undefined,
      recipe: lineas(nuevo.recipe ?? []),
      packaging: lineas(nuevo.packaging ?? []),
    } as never);
    return plano(doc);
  }

  async actualizar(id: string, cambios: CambiosProductoVendible): Promise<ProductoVendibleData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    if (!doc) return null;
    const campos = doc as unknown as Record<string, unknown>;
    for (const [campo, valor] of Object.entries(cambios)) {
      if (valor === undefined) continue;
      if (valor === null) campos[campo] = undefined;
      else if (REFS.has(campo)) campos[campo] = oid(valor as string);
      else if (campo === 'recipe' || campo === 'packaging') campos[campo] = lineas(valor as LineaRecetaNueva[]);
      else campos[campo] = valor;
    }
    await doc.save();
    return plano(doc);
  }

  async eliminar(id: string): Promise<void> {
    if (!idValido(id)) return;
    await this.model.deleteOne({ _id: oid(id) }).exec();
  }

  async eliminarAutomaticosDeInventario(productoId: string): Promise<void> {
    await this.model.deleteMany({ inventoryProductId: oid(productoId), autoFromInventory: true }).exec();
  }
}
