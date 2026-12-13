import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomBytes } from 'crypto';
import type { ProductoData } from '../../inventory/domain/producto';
import {
  CatalogProduct,
  CatalogProductDocument,
} from '../infrastructure/schemas/catalog-product.schema';
import { CreateCatalogProductDto } from './dto/create-catalog-product.dto';
import { UpdateCatalogProductDto } from './dto/update-catalog-product.dto';
import { RecipeLineDto } from './dto/recipe-line.dto';
import { CatalogSourceType } from '../domain/catalog.constants';
import {
  PRODUCT_IMAGE_MAX_BYTES,
  PRODUCT_IMAGE_TYPES_LABEL,
  type UploadedImage,
} from '../../../shared/storage/product-image';
import {
  IMAGE_MIMES,
  validateUploadedFile,
} from '../../../shared/storage/file-signature';
import { StorageService } from '../../../shared/storage/storage.service';
import { ProductsService } from '../../inventory/application/products.service';
import { Product } from '../../inventory/infrastructure/schemas/product.schema';
import { ProductCategory } from '../../inventory/infrastructure/schemas/product-category.schema';
import { TenantContext } from '../../../shared/tenancy/tenant-context';
import { cop, redondearA } from '../../finance/domain/money.util';

const PRODUCT_POPULATE = 'name sku unit';

/**
 * Se re-exporta desde `shared/storage` —donde vive ahora, porque la foto del
 * empaque en inventario usa exactamente la misma forma— para no romper a quien
 * ya la importaba de aquí.
 */
export type { UploadedImage };

/**
 * Resuelve el id de una referencia que puede estar poblada (documento con `_id`)
 * o venir como `ObjectId`/string. Evita `doc.toString()` sobre un documento
 * poblado, que no devuelve el id.
 */
function refId(ref: unknown): string {
  if (ref && typeof ref === 'object' && '_id' in ref) {
    return String((ref as { _id: unknown })._id);
  }
  return String(ref);
}

@Injectable()
export class CatalogService {
  constructor(
    @InjectModel(CatalogProduct.name)
    private readonly model: Model<CatalogProductDocument>,
    // Modelos referenciados por `populate`. Se pasan EXPLÍCITOS a populate para
    // que mongoose no dependa de que el modelo por ref ("Product",
    // "ProductCategory") ya esté compilado en la conexión del tenant activo
    // (si no lo estaba, lanzaba MissingSchemaError al entrar directo al POS).
    @InjectModel(Product.name)
    private readonly productModel: Model<unknown>,
    @InjectModel(ProductCategory.name)
    private readonly categoryModel: Model<unknown>,
    // forwardRef: inventario y catálogo se referencian mutuamente (el inventario
    // llama a `syncFromInventory` al guardar un ítem con precio).
    @Inject(forwardRef(() => ProductsService))
    private readonly inventory: ProductsService,
    private readonly storage: StorageService,
  ) {}

  list(includeInactive = false): Promise<CatalogProductDocument[]> {
    const filter = includeInactive ? {} : { active: true };
    return this.model
      .find(filter)
      .populate({ path: 'categoryId', select: 'name', model: this.categoryModel })
      .populate({ path: 'inventoryProductId', select: PRODUCT_POPULATE, model: this.productModel })
      .populate({ path: 'recipe.productId', select: PRODUCT_POPULATE, model: this.productModel })
      .populate({ path: 'packaging.productId', select: PRODUCT_POPULATE, model: this.productModel })
      .sort({ name: 1 })
      .exec();
  }

  async getOrFail(id: string): Promise<CatalogProductDocument> {
    const doc = Types.ObjectId.isValid(id)
      ? await this.model
          .findById(id)
          .populate({ path: 'categoryId', select: 'name', model: this.categoryModel })
          .populate({ path: 'inventoryProductId', select: PRODUCT_POPULATE, model: this.productModel })
          .populate({ path: 'recipe.productId', select: PRODUCT_POPULATE, model: this.productModel })
          .populate({ path: 'packaging.productId', select: PRODUCT_POPULATE, model: this.productModel })
          .exec()
      : null;
    if (!doc) throw new NotFoundException('Producto no encontrado');
    return doc;
  }

  async create(dto: CreateCatalogProductDto): Promise<CatalogProductDocument> {
    const source = await this.resolveSource(
      dto.sourceType,
      dto.inventoryProductId,
      dto.qtyPerUnit,
      dto.recipe,
    );

    // El SKU de un producto "del inventario" lo manda el ítem vinculado
    // (fuente única de verdad); el de una receta lo define el usuario.
    const { sku: derivedSku, ...sourceFields } = source;
    const sku = (derivedSku ?? dto.sku).trim().toUpperCase();
    const exists = await this.model.findOne({ sku }).exec();
    if (exists) {
      throw new ConflictException(`Ya existe un producto con el SKU ${sku}`);
    }
    // En una receta el SKU lo escribe el usuario: no debe chocar con el de un
    // ítem de inventario (los productos "del inventario" sí lo comparten a
    // propósito, por eso solo se valida cuando no viene heredado).
    if (!derivedSku) {
      await this.ensureSkuFreeInInventory(sku);
    }

    const created = await this.model.create({
      sku,
      name: dto.name,
      description: dto.description,
      categoryId: dto.categoryId
        ? new Types.ObjectId(dto.categoryId)
        : undefined,
      salePrice: dto.salePrice,
      ivaRate: dto.ivaRate ?? 19,
      ivaType: dto.ivaType ?? 'gravado',
      tratamientoFiscal: dto.tratamientoFiscal,
      bolsaPlastica: dto.bolsaPlastica ?? false,
      active: dto.active ?? true,
      packaging: await this.resolvePackaging(dto.packaging),
      // Dinero en entero: el peso no tiene centavos y un costo con decimales
      // solo produce totales que no cuadran al sumarlos.
      laborCost: cop(dto.laborCost ?? 0),
      packagingCost: cop(dto.packagingCost ?? 0),
      ...sourceFields,
    });
    return this.getOrFail(created.id);
  }

  async update(
    id: string,
    dto: UpdateCatalogProductDto,
  ): Promise<CatalogProductDocument> {
    const product = await this.model.findById(id).exec();
    if (!product) throw new NotFoundException('Producto no encontrado');

    if (dto.name !== undefined) product.name = dto.name;
    if (dto.description !== undefined)
      product.description = dto.description || undefined;
    if (dto.salePrice !== undefined) product.salePrice = dto.salePrice;
    if (dto.ivaRate !== undefined) product.ivaRate = dto.ivaRate;
    if (dto.ivaType !== undefined) product.ivaType = dto.ivaType;
    if (dto.bolsaPlastica !== undefined) product.bolsaPlastica = dto.bolsaPlastica;
    if (dto.active !== undefined) product.active = dto.active;
    // El empaque es independiente de la fuente: una lista vacía lo quita.
    if (dto.packaging !== undefined) {
      product.packaging = await this.resolvePackaging(dto.packaging);
    }
    // Igual que el empaque, los costos escritos en dinero no dependen de la
    // fuente: una receta y una galleta comprada hecha pueden tener los dos.
    if (dto.laborCost !== undefined) {
      product.laborCost = cop(dto.laborCost);
    }
    if (dto.packagingCost !== undefined) {
      product.packagingCost = cop(dto.packagingCost);
    }

    if (dto.categoryId !== undefined) {
      if (dto.categoryId === '') {
        product.categoryId = undefined;
      } else if (Types.ObjectId.isValid(dto.categoryId)) {
        product.categoryId = new Types.ObjectId(dto.categoryId);
      } else {
        throw new BadRequestException('categoryId inválido');
      }
    }

    // Si cambia la fuente (o sus datos), se revalida y se normaliza el otro
    // bloque para que no queden datos incoherentes de la fuente anterior.
    const sourceType = dto.sourceType ?? product.sourceType;
    const touchesSource =
      dto.sourceType !== undefined ||
      dto.inventoryProductId !== undefined ||
      dto.qtyPerUnit !== undefined ||
      dto.recipe !== undefined;
    let derivedSku: string | undefined;
    if (touchesSource) {
      const source = await this.resolveSource(
        sourceType,
        dto.inventoryProductId ??
          product.inventoryProductId?.toString() ??
          undefined,
        dto.qtyPerUnit ?? product.qtyPerUnit,
        dto.recipe ??
          product.recipe.map((l) => ({
            productId: l.productId.toString(),
            qty: l.qty,
          })),
      );
      product.sourceType = source.sourceType;
      product.inventoryProductId = source.inventoryProductId;
      product.qtyPerUnit = source.qtyPerUnit;
      product.recipe = source.recipe;
      derivedSku = source.sku;
    }

    // SKU: en modo inventario queda atado al del ítem vinculado; en receta lo
    // define el usuario. Se ignora dto.sku para productos del inventario.
    const nextSku =
      product.sourceType === 'inventory' ? derivedSku : dto.sku;
    if (nextSku) {
      const sku = nextSku.trim().toUpperCase();
      if (sku !== product.sku) {
        const clash = await this.model
          .findOne({ sku, _id: { $ne: product._id } })
          .exec();
        if (clash) {
          throw new ConflictException(
            `Ya existe un producto con el SKU ${sku}`,
          );
        }
        // Igual que al crear: el SKU de una receta no puede pisar un ítem de
        // inventario (en modo inventario el SKU viene heredado, no se valida).
        if (product.sourceType !== 'inventory') {
          await this.ensureSkuFreeInInventory(sku);
        }
        product.sku = sku;
      }
    }

    await product.save();
    return this.getOrFail(product.id);
  }

  async remove(id: string): Promise<void> {
    const product = Types.ObjectId.isValid(id)
      ? await this.model.findById(id).exec()
      : null;
    if (!product) throw new NotFoundException('Producto no encontrado');
    const pathname = product.imagePathname;
    await product.deleteOne();
    // Después de borrar el producto: si esto falla, queda un archivo huérfano,
    // no un producto que no se pudo eliminar.
    if (pathname) await this.storage.remove(pathname);
  }

  /**
   * Guarda (o reemplaza) la foto del producto.
   *
   * El orden importa: primero se sube la nueva, luego se guarda el producto y
   * solo al final se borra la anterior. Al revés, un fallo a mitad dejaría la
   * ficha apuntando a un archivo que ya no existe.
   */
  async setImage(
    id: string,
    file: UploadedImage,
  ): Promise<CatalogProductDocument> {
    const product = Types.ObjectId.isValid(id)
      ? await this.model.findById(id).exec()
      : null;
    if (!product) throw new NotFoundException('Producto no encontrado');

    if (file.size > PRODUCT_IMAGE_MAX_BYTES) {
      throw new BadRequestException(
        `La imagen supera los ${redondearA(PRODUCT_IMAGE_MAX_BYTES / 1024 / 1024, 0)} MB.`,
      );
    }
    // El tipo sale de los bytes, no del mimetype que declara el cliente.
    const detected = validateUploadedFile(
      file.buffer,
      IMAGE_MIMES,
      PRODUCT_IMAGE_TYPES_LABEL,
    );
    const extension = detected.ext;

    // La ruta lleva la empresa delante: en un store compartido por todos los
    // tenants, eso mantiene separado lo de cada negocio y hace evidente de quién
    // es cada archivo. El sufijo aleatorio evita que la CDN sirva la foto vieja
    // cacheada cuando se reemplaza.
    const { businessId } = TenantContext.currentOrThrow();
    const pathname = `catalogo/${businessId}/${product.id}-${randomBytes(6).toString('hex')}.${extension}`;
    const stored = await this.storage.upload(
      pathname,
      file.buffer,
      detected.mime,
    );

    const previous = product.imagePathname;
    product.imageUrl = stored.url;
    product.imagePathname = stored.pathname;
    await product.save();

    if (previous && previous !== stored.pathname) {
      await this.storage.remove(previous);
    }
    return this.getOrFail(product.id);
  }

  /** Quita la foto del producto (y el archivo del store). */
  async removeImage(id: string): Promise<CatalogProductDocument> {
    const product = Types.ObjectId.isValid(id)
      ? await this.model.findById(id).exec()
      : null;
    if (!product) throw new NotFoundException('Producto no encontrado');

    const previous = product.imagePathname;
    product.imageUrl = undefined;
    product.imagePathname = undefined;
    await product.save();
    if (previous) await this.storage.remove(previous);
    return this.getOrFail(product.id);
  }

  /**
   * Catálogo vendible del POS: activo y con precio de venta. Puebla el ítem de
   * inventario vinculado (sku + barcode) para que el POS pueda emparejar por
   * código de barras al escanear.
   */
  listSellable(): Promise<CatalogProductDocument[]> {
    return this.model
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
  }

  /**
   * Carga un producto de catálogo asegurando que se puede vender (activo y con
   * precio). Lo usa el POS al registrar la venta (precio siempre del servidor).
   */
  async loadSellableOrFail(
    id: string,
    opts: { allowInactive?: boolean } = {},
  ): Promise<CatalogProductDocument> {
    const doc = Types.ObjectId.isValid(id)
      ? await this.model.findById(id).exec()
      : null;
    if (!doc) throw new NotFoundException('Producto no encontrado');
    // `allowInactive`: venta offline ya cobrada que se registra con lo que se
    // cobró (autorizada); el precio lo pone el comprobante, no la ficha.
    if (opts.allowInactive) return doc;
    if (!doc.active || !doc.salePrice || doc.salePrice <= 0) {
      throw new BadRequestException(
        `${doc.name} no está disponible para la venta`,
      );
    }
    return doc;
  }

  /**
   * Expande un producto vendible en las salidas de inventario que genera
   * (ítem directo o ingredientes de la receta), sin ir a la BD. Lo usa el POS
   * para calcular disponibilidad y descontar del inventario en cada venta.
   */
  componentsOf(
    product: CatalogProductDocument,
    qty = 1,
  ): { productId: string; qty: number }[] {
    if (product.sourceType === 'inventory') {
      if (!product.inventoryProductId) return [];
      return [
        {
          // `inventoryProductId` puede venir poblado (listSellable) o como
          // ObjectId (loadSellableOrFail): en ambos casos se resuelve el id.
          productId: refId(product.inventoryProductId),
          qty: (product.qtyPerUnit ?? 1) * qty,
        },
      ];
    }
    return product.recipe.map((line) => ({
      productId: line.productId.toString(),
      qty: line.qty * qty,
    }));
  }

  /**
   * Empaque que gasta vender `qty` unidades: la bolsa, el vaso, la cuchara.
   *
   * Va SEPARADO de `componentsOf` y no mezclado dentro, por dos razones que
   * conviene no revolver:
   *
   * 1. La mercancía puede bloquear una venta por falta de stock; el empaque no.
   *    Si el sistema cree que no hay bolsas, casi seguro sí las hay y alguien no
   *    registró la compra — tumbar la caja por eso sería peor que el descuadre.
   * 2. Al devolver parte de una venta se devuelve la mercancía, no el empaque:
   *    la bolsa ya se usó. Como la devolución arma lo que vuelve con
   *    `componentsOf`, dejar el empaque fuera resuelve eso solo.
   */
  packagingOf(
    product: CatalogProductDocument,
    qty = 1,
  ): { productId: string; qty: number }[] {
    return (product.packaging ?? []).map((line) => ({
      productId: refId(line.productId),
      qty: line.qty * qty,
    }));
  }

  /**
   * Empaque que declaran las fichas de estos vendibles, sumado por ítem y con
   * nombre. Es lo que el POS propone mientras la venta no tenga historial.
   *
   * Una sola consulta con `packaging.productId` poblado, y no un `getOrFail`
   * por línea: esto se llama al abrir la pantalla de cobro, con el cliente
   * delante, y un carrito de diez productos serían veinte viajes a la base.
   */
  async packagingSeedFor(
    lines: { productId: string; qty: number }[],
  ): Promise<{ productId: string; name: string; qty: number }[]> {
    const ids = lines
      .map((l) => l.productId)
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));
    if (ids.length === 0) return [];

    const products = await this.model
      .find({ _id: { $in: ids } })
      .select('packaging')
      .populate({
        path: 'packaging.productId',
        select: PRODUCT_POPULATE,
        model: this.productModel,
      })
      .exec();
    const byId = new Map(products.map((p) => [String(p._id), p]));

    const qty = new Map<string, number>();
    const names = new Map<string, string>();
    for (const line of lines) {
      const product = byId.get(line.productId);
      if (!product) continue;
      for (const packLine of product.packaging ?? []) {
        const id = refId(packLine.productId);
        qty.set(id, (qty.get(id) ?? 0) + packLine.qty * line.qty);
        const ref = packLine.productId as unknown as { name?: string } | null;
        if (ref?.name) names.set(id, ref.name);
      }
    }
    return [...qty.entries()].map(([productId, total]) => ({
      productId,
      name: names.get(productId) ?? '',
      qty: total,
    }));
  }

  /**
   * Ítems de inventario que alguna ficha de producto declara como su empaque,
   * sin repetidos. Lo usa Inventario para adoptarlos en la sección de Empaques:
   * si una bolsa ya figura como empaque de la galleta, es un empaque, y no hay
   * por qué obligar a nadie a volver a decirlo.
   */
  async packagingProductIds(): Promise<string[]> {
    const products = await this.model
      .find({ 'packaging.0': { $exists: true } })
      .select('packaging')
      .exec();
    const ids = new Set<string>();
    for (const product of products) {
      for (const line of product.packaging ?? []) ids.add(refId(line.productId));
    }
    return [...ids];
  }

  /**
   * Código de barras del ítem de inventario vinculado (solo productos de fuente
   * inventario y solo si `inventoryProductId` viene poblado, p. ej. desde
   * `listSellable`). Lo usa el POS para escanear. Las recetas no tienen barcode.
   */
  barcodeOf(product: CatalogProductDocument): string | null {
    if (product.sourceType !== 'inventory') return null;
    const ref = product.inventoryProductId as unknown as
      | { barcode?: string }
      | null
      | undefined;
    return ref?.barcode ?? null;
  }

  /**
   * Variante a la que pertenece el vendible: bajo qué producto padre se agrupa
   * y con qué valores (Talla: M, Color: Rojo). Solo funciona con
   * `inventoryProductId` poblado (p. ej. desde `listSellable`).
   *
   * Que devuelva `null` es el caso normal —la inmensa mayoría de productos no
   * son variantes— y significa "píntalo como una tarjeta suelta".
   */
  variantInfoOf(product: CatalogProductDocument): {
    groupId: string;
    groupName: string;
    attrs: Record<string, string>;
    axes: { name: string; values: string[] }[];
  } | null {
    if (product.sourceType !== 'inventory') return null;
    const ref = product.inventoryProductId as unknown as
      | {
          variantAttrs?: Record<string, string>;
          variantOf?: {
            _id?: unknown;
            name?: string;
            variantAxes?: { name: string; values: string[] }[];
          } | null;
        }
      | null
      | undefined;
    const parent = ref?.variantOf;
    if (!parent || !parent._id) return null;
    return {
      groupId: String(parent._id),
      groupName: parent.name ?? product.name,
      attrs: ref?.variantAttrs ?? {},
      // El orden de los valores tal como los escribió el comerciante. Sin esto
      // el POS solo puede ordenar alfabéticamente y las tallas salen
      // "L · M · S · XL", que no es el orden en que nadie piensa una talla.
      axes: parent.variantAxes ?? [],
    };
  }

  /** Versión que carga el producto por id (para usos puntuales). */
  async componentsFor(
    id: string,
    qty: number,
  ): Promise<{ productId: string; qty: number }[]> {
    const product = await this.model.findById(id).exec();
    if (!product) throw new NotFoundException('Producto no encontrado');
    return this.componentsOf(product, qty);
  }

  /**
   * Valida y normaliza los campos según la fuente elegida. Devuelve el bloque
   * de campos listo para persistir, con el otro bloque vaciado.
   */
  private async resolveSource(
    sourceType: CatalogSourceType,
    inventoryProductId: string | undefined,
    qtyPerUnit: number | undefined,
    recipe: RecipeLineDto[] | undefined,
  ): Promise<{
    sourceType: CatalogSourceType;
    inventoryProductId?: Types.ObjectId;
    qtyPerUnit?: number;
    recipe: { productId: Types.ObjectId; qty: number }[];
    /** SKU heredado del ítem de inventario (solo en modo inventario). */
    sku?: string;
  }> {
    // Un negocio retail no maneja productos con receta (se refuerza aquí, más
    // allá de la UI, por si la petición llega directo por API). El giro viaja en
    // el contexto de tenant (claim `biztype` del token).
    if (sourceType === 'recipe' && TenantContext.current()?.tipoNegocio === 'retail') {
      throw new BadRequestException(
        'Un negocio retail no maneja productos con receta',
      );
    }

    if (sourceType === 'inventory') {
      if (!inventoryProductId) {
        throw new BadRequestException(
          'Selecciona el ítem de inventario que se venderá',
        );
      }
      const item = await this.loadInventoryItemOrFail(inventoryProductId);
      return {
        sourceType,
        inventoryProductId: new Types.ObjectId(inventoryProductId),
        qtyPerUnit: qtyPerUnit && qtyPerUnit > 0 ? qtyPerUnit : 1,
        recipe: [],
        sku: item.sku,
      };
    }

    // sourceType === 'recipe'
    const lines = this.mergeRecipe(recipe ?? []);
    if (lines.length === 0) {
      throw new BadRequestException('Agrega al menos un ingrediente a la receta');
    }
    for (const line of lines) {
      await this.loadInventoryItemOrFail(line.productId.toString());
    }
    return { sourceType, qtyPerUnit: undefined, recipe: lines };
  }

  /**
   * Valida y normaliza el empaque que se gasta al vender una unidad.
   *
   * No pasa por `resolveSource` porque no es una fuente: un producto puede
   * venir del inventario o de una receta y, además, gastar una bolsa. Son dos
   * preguntas distintas —de qué está hecho y en qué se entrega— y mezclarlas
   * fue lo que dejó sin empaque a todo lo que se compra ya hecho.
   */
  private async resolvePackaging(
    packaging: RecipeLineDto[] | undefined,
  ): Promise<{ productId: Types.ObjectId; qty: number }[]> {
    if (!packaging || packaging.length === 0) return [];
    const lines = this.mergeRecipe(packaging);
    for (const line of lines) {
      await this.loadInventoryItemOrFail(line.productId.toString());
    }
    return lines;
  }

  /** Suma cantidades de ingredientes repetidos para no dejar líneas dobles. */
  private mergeRecipe(
    recipe: RecipeLineDto[],
  ): { productId: Types.ObjectId; qty: number }[] {
    const byProduct = new Map<string, number>();
    for (const line of recipe) {
      byProduct.set(
        line.productId,
        (byProduct.get(line.productId) ?? 0) + line.qty,
      );
    }
    return [...byProduct.entries()].map(([productId, qty]) => ({
      productId: new Types.ObjectId(productId),
      qty,
    }));
  }

  /**
   * Impide que el SKU de una receta reutilice el de un ítem de inventario.
   * (Los productos vinculados a inventario sí lo comparten a propósito.)
   */
  private async ensureSkuFreeInInventory(sku: string): Promise<void> {
    const invItem = await this.inventory.findBySku(sku);
    if (invItem) {
      throw new ConflictException(
        `El SKU ${sku} ya pertenece a un ítem de inventario`,
      );
    }
  }

  /**
   * Sincroniza el vendible del POS que corresponde a un ítem de inventario.
   *
   * Un ítem de inventario **vendible** —activo, con `salePrice > 0` y que no sea
   * el padre-plantilla de variantes— aparece solo en el POS: aquí se
   * crea/actualiza su producto de catálogo "automático" (fuente inventario, 1
   * unidad de stock por venta). Si deja de ser vendible (pierde el precio o se
   * inactiva), se elimina.
   *
   * **El `itemType` NO decide.** Lo decide el precio de venta, que es donde el
   * usuario declara la intención. Esta condición miraba `itemType === 'product'`
   * y eso dejó la función muerta para el camino principal: la ficha de
   * inventario crea su "Producto" como `ingredient` (`product` solo lo usan hoy
   * las variantes de retail, que sí entraban), así que un tendero le ponía
   * precio a su gaseosa y nunca aparecía en la caja; tocaba volver a crearla a
   * mano en /productos. Un `assembly` también se vende —es lo que sale de
   * Producción—, así que tampoco tiene por qué quedar fuera.
   *
   * Solo toca los vendibles automáticos (`autoFromInventory: true`): los que el
   * usuario creó a mano en /productos (precio, receta o IVA propios) no se
   * pisan —incluidos los que publica Producción—, y si ya existe uno manual
   * para este ítem, no se duplica.
   */
  async syncFromInventory(product: ProductoData): Promise<void> {
    const productId = new Types.ObjectId(product.id);
    const categoryId = product.categoryId
      ? new Types.ObjectId(product.categoryId)
      : undefined;
    const price = product.salePrice ?? 0;
    const isParent = Boolean(
      product.variantAxes && product.variantAxes.length > 0,
    );
    // El empaque es la única excepción a "lo decide el precio de venta": una
    // bolsa con precio escrito por error no tiene por qué aparecer como plato
    // en la caja, y su precio en la ficha de inventario es el de COMPRA de un
    // paquete de cien. Si de verdad se vende la bolsa suelta, se crea su
    // producto a mano en /productos, que es donde se declara esa intención.
    const sellable =
      product.active && price > 0 && !isParent && !product.isPackaging;

    const existingAuto = await this.model
      .findOne({ inventoryProductId: productId, autoFromInventory: true })
      .exec();

    if (!sellable) {
      // Dejó de ser vendible: se retira del POS (las ventas ya guardan su propio
      // snapshot, así que borrar el vendible no afecta el histórico).
      if (existingAuto) {
        const pathname = existingAuto.imagePathname;
        await existingAuto.deleteOne();
        if (pathname) await this.storage.remove(pathname);
      }
      return;
    }

    const sku = product.sku.trim().toUpperCase();

    if (existingAuto) {
      existingAuto.sku = sku;
      existingAuto.name = product.name;
      existingAuto.categoryId = categoryId;
      existingAuto.salePrice = price;
      existingAuto.sourceType = 'inventory';
      existingAuto.inventoryProductId = productId;
      existingAuto.qtyPerUnit = 1;
      existingAuto.active = true;
      await existingAuto.save();
      return;
    }

    // No dupliques un vendible que el usuario ya creó a mano para este ítem o
    // que ya usa este SKU (el índice de SKU es único, además).
    const manual = await this.model
      .findOne({
        autoFromInventory: { $ne: true },
        $or: [{ inventoryProductId: productId }, { sku }],
      })
      .exec();
    if (manual) return;

    await this.model.create({
      sku,
      name: product.name,
      categoryId,
      salePrice: price,
      ivaRate: 19,
      ivaType: 'gravado',
      sourceType: 'inventory',
      inventoryProductId: productId,
      qtyPerUnit: 1,
      recipe: [],
      active: true,
      autoFromInventory: true,
    });
  }

  /**
   * Vendibles del POS que se abastecen de los ítems de inventario indicados,
   * como mapa `inventoryProductId -> vendible`.
   *
   * Lo consulta Producción para responder la pregunta que cierra el circuito:
   * este terminado que acabo de fabricar, ¿ya se puede vender y a qué precio?
   * Devuelve solo los de fuente `inventory`: un vendible por receta consume sus
   * ingredientes al vender y no representa al terminado en bodega.
   */
  async listByInventoryProducts(
    productIds: (Types.ObjectId | string)[],
  ): Promise<Map<string, CatalogProductDocument>> {
    if (productIds.length === 0) return new Map();
    const rows = await this.model
      .find({
        sourceType: 'inventory',
        inventoryProductId: {
          $in: productIds.map((id) => new Types.ObjectId(id)),
        },
      })
      .exec();
    return new Map(
      rows
        .filter((r) => r.inventoryProductId)
        .map((r) => [r.inventoryProductId!.toString(), r]),
    );
  }

  /**
   * Retira del POS el vendible automático de un ítem de inventario que se
   * eliminó. Solo borra el automático; un vendible manual (o una receta que use
   * el ítem) es responsabilidad del usuario.
   */
  async removeForInventory(productId: Types.ObjectId | string): Promise<void> {
    const id =
      typeof productId === 'string' ? new Types.ObjectId(productId) : productId;
    await this.model
      .deleteMany({ inventoryProductId: id, autoFromInventory: true })
      .exec();
  }

  /** Carga el ítem de inventario (para heredar su SKU) o lanza 400 claro. */
  private async loadInventoryItemOrFail(id: string): Promise<{ sku: string }> {
    try {
      return await this.inventory.getOrFail(id);
    } catch {
      throw new BadRequestException(
        'Uno de los ítems de inventario no existe o fue eliminado',
      );
    }
  }
}
