import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { CatalogService } from '../../catalog/application/catalog.service';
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
import { TenantContext } from '../../../shared/tenancy/tenant-context';
import {
  PRODUCTO_REPOSITORY,
  type ProductoRepository,
} from '../domain/repositories/producto.repository';
import {
  CATEGORIA_PRODUCTO_REPOSITORY,
  type CategoriaProductoRepository,
} from '../domain/repositories/categoria-producto.repository';
import type {
  CambiosProducto,
  CategoriaProductoData,
  ProductoData,
  ProductoListado,
} from '../domain/producto';
import {
  PurchasePresentation,
  normalizePurchase,
} from '../domain/purchase-unit';
import {
  SIMILAR_MIN_SCORE,
  productSimilarity,
} from '../domain/product-similarity';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { CreateCategoryDto } from './dto/create-category.dto';
import { CreateProductVariantsDto } from './dto/create-product-variants.dto';
import {
  ImportProductRow,
  ImportProductsResult,
} from './dto/import-products.dto';
import { esIdValido } from '../domain/id-valido';
import { redondearA } from '../../finance/domain/money.util';
import { contar } from '../../../shared/texto/contar';

/** Producto cartesiano de varias listas: [[S,M],[Rojo,Azul]] → [[S,Rojo],…]. */
function cartesian(lists: string[][]): string[][] {
  return lists.reduce<string[][]>(
    (acc, list) => acc.flatMap((combo) => list.map((v) => [...combo, v])),
    [[]],
  );
}

/** Normaliza un valor de eje para el SKU: mayúsculas, sin tildes ni símbolos. */
function slugToken(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Z0-9]+/g, '');
}

@Injectable()
export class ProductsService {
  constructor(
    @Inject(PRODUCTO_REPOSITORY)
    private readonly productos: ProductoRepository,
    @Inject(CATEGORIA_PRODUCTO_REPOSITORY)
    private readonly categorias: CategoriaProductoRepository,
    // forwardRef: catálogo e inventario se referencian mutuamente. Se usa para
    // reflejar en el POS (catálogo) los ítems con precio de venta.
    @Inject(forwardRef(() => CatalogService))
    private readonly catalog: CatalogService,
    private readonly storage: StorageService,
  ) {}

  /**
   * Refleja el ítem en el catálogo vendible del POS (mejor esfuerzo). Un fallo
   * aquí no debe tumbar la operación de inventario, así que se traga el error;
   * el ítem queda guardado aunque su vendible no se haya sincronizado.
   */
  private async syncCatalog(product: ProductoData): Promise<void> {
    try {
      await this.catalog.syncFromInventory(product);
    } catch {
      /* no romper la escritura de inventario si el catálogo falla */
    }
  }

  /** Retira del POS el vendible automático de un ítem eliminado (best-effort). */
  async syncCatalogRemoved(productId: string): Promise<void> {
    try {
      await this.catalog.removeForInventory(productId);
    } catch {
      /* el ítem ya se borró; un fallo aquí no debe propagarse */
    }
  }

  /** Vuelve a reflejar el ítem en el POS (lo usa la fusión de productos). */
  async syncCatalogFor(product: ProductoData): Promise<void> {
    await this.syncCatalog(product);
  }

  /**
   * Productos activos que se parecen a este: los candidatos a duplicado que se
   * ofrecen al fusionar. El mismo código de barras cuenta como idéntico.
   */
  async similar(
    id: string,
    limit = 8,
  ): Promise<{ product: ProductoData; score: number }[]> {
    const product = await this.getOrFail(id);
    const others = await this.productos.listarActivasNoFusionadas(product.id);
    const barcode = product.barcode?.trim();
    return others
      .map((other) => ({
        product: other,
        score:
          barcode && other.barcode?.trim() === barcode
            ? 1
            : productSimilarity(product.name, other.name),
      }))
      .filter((candidate) => candidate.score >= SIMILAR_MIN_SCORE)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  // ─── Productos ─────────────────────────────────────────────────────────────

  /**
   * Ítems de inventario.
   *
   * `isPackaging` filtra por la marca de empaque: `true` para la sección de
   * Empaques y el selector del POS, `false` para "Insumos y mercancía", y sin
   * valor para todo junto (que es lo que pedía todo el mundo antes de que los
   * empaques tuvieran sitio propio, y lo que sigue usando la fusión, la factura
   * por foto y la actualización de precios).
   *
   * El filtro se escribe `{ $ne: true }` y no `{ isPackaging: false }` porque
   * las fichas creadas antes de esta versión no tienen el campo: buscar por
   * `false` las dejaría fuera de su propia pantalla.
   */
  async list(
    includeInactive = false,
    isPackaging?: boolean,
  ): Promise<ProductoListado[]> {
    const productos = await this.productos.listar({
      incluirInactivos: includeInactive,
      esEmpaque: isPackaging,
    });
    return this.withCategory(productos);
  }

  /**
   * Resuelve la categoría de cada ficha aquí y no con un populate de la base:
   * la respuesta sigue llevando `{ _id, name }` (o null si la categoría ya no
   * existe), que es lo que lee la pantalla.
   */
  async withCategory(productos: ProductoData[]): Promise<ProductoListado[]> {
    const ids = [...new Set(productos.map((p) => p.categoryId).filter((c): c is string => !!c))];
    const porId = new Map((await this.categorias.buscarPorIds(ids)).map((c) => [c.id, c]));
    return productos.map((p) => {
      const { categoryId, ...resto } = p;
      if (!categoryId) return resto;
      const categoria = porId.get(categoryId);
      return {
        ...resto,
        categoryId: categoria ? { _id: categoria.id, name: categoria.name } : null,
      };
    });
  }

  async getOrFail(id: string): Promise<ProductoData> {
    const product = await this.productos.buscarPorId(id);
    if (!product) throw new NotFoundException('Producto no encontrado');
    return product;
  }

  /**
   * Guarda (o reemplaza) la foto de la ficha de inventario.
   *
   * Es el mismo procedimiento que el de la foto del vendible, con el mismo
   * orden a propósito: primero se sube la nueva, luego se guarda la ficha y
   * solo al final se borra la anterior. Al revés, un fallo a mitad dejaría la
   * ficha apuntando a un archivo que ya no existe.
   */
  async setImage(id: string, file: UploadedImage): Promise<ProductoData> {
    const product = await this.getOrFail(id);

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

    // Prefijo propio (`inventario/`) y no el del catálogo: son fichas distintas
    // y conviene poder mirar el bucket y saber de quién es cada archivo. La
    // empresa va delante por lo mismo que allí, y el sufijo aleatorio evita que
    // la CDN sirva la foto vieja cacheada al reemplazarla.
    const { businessId } = TenantContext.currentOrThrow();
    const pathname = `inventario/${businessId}/${product.id}-${randomBytes(6).toString('hex')}.${extension}`;
    const stored = await this.storage.upload(
      pathname,
      file.buffer,
      detected.mime,
    );

    const previous = product.imagePathname;
    const saved = await this.guardar(product.id, {
      imageUrl: stored.url,
      imagePathname: stored.pathname,
    });

    if (previous && previous !== stored.pathname) {
      await this.storage.remove(previous);
    }
    return saved;
  }

  /**
   * Borra un archivo del store por su ruta, sin tocar ninguna ficha. Lo usa el
   * borrado de productos, que ya no tiene ficha desde la que llamar a
   * `removeImage`. Mejor esfuerzo: un huérfano en el store molesta, un 500 al
   * borrar un producto ya borrado molesta más.
   */
  async removeStoredImage(pathname: string): Promise<void> {
    try {
      await this.storage.remove(pathname);
    } catch {
      /* el producto ya se borró; un fallo aquí no debe propagarse */
    }
  }

  /** Quita la foto de la ficha de inventario (y el archivo del store). */
  async removeImage(id: string): Promise<ProductoData> {
    const product = await this.getOrFail(id);
    const previous = product.imagePathname;
    const saved = await this.guardar(product.id, {
      imageUrl: undefined,
      imagePathname: undefined,
    });
    if (previous) await this.storage.remove(previous);
    return saved;
  }

  /** Guarda cambios sobre una ficha que ya se leyó; falla si desapareció entre tanto. */
  private async guardar(id: string, cambios: CambiosProducto): Promise<ProductoData> {
    const saved = await this.productos.actualizar(id, cambios);
    if (!saved) throw new NotFoundException('Producto no encontrado');
    return saved;
  }

  /**
   * Marca como empaque los ítems que ya se usaban de empaque en la ficha de
   * algún producto vendible, y devuelve cuántos cambió.
   *
   * Existe para que la sección de Empaques no nazca vacía para quien ya había
   * configurado "cada galleta gasta una bolsa" antes de que los empaques
   * tuvieran sitio propio: esas bolsas están ahí, revueltas entre los insumos,
   * y nadie se acuerda de cuáles eran. Es idempotente —solo toca las que aún no
   * están marcadas— y lo dispara una persona desde la pantalla, no un
   * despliegue: marcar fichas ajenas sin avisar es justo lo que no se debe
   * hacer solo.
   */
  async adoptPackagingFromCatalog(): Promise<{ marcados: number }> {
    const ids = await this.catalog.packagingProductIds();
    if (ids.length === 0) return { marcados: 0 };
    return { marcados: await this.productos.marcarComoEmpaque(ids) };
  }

  /**
   * Valida la presentación de compra y la deja lista para asignar.
   *
   * La regla vive en `domain/purchase-unit.ts` y lanza `Error` pelado; aquí se
   * traduce a 400 para que el usuario vea el porqué en vez de un 500. La
   * importación masiva la llama igual: atrapa el error por fila y lo reporta
   * junto al SKU sin tumbar el resto del lote.
   */
  private purchaseFields(
    unit: string | undefined | null,
    factor: number | undefined | null,
  ): PurchasePresentation {
    try {
      return normalizePurchase(unit, factor);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'Presentación de compra inválida',
      );
    }
  }

  /** Busca un ítem de inventario por SKU (normalizado). Null si no existe. */
  findBySku(sku: string): Promise<ProductoData | null> {
    return this.productos.buscarPorSku(sku.trim().toUpperCase());
  }

  async create(dto: CreateProductDto): Promise<ProductoData> {
    const sku = dto.sku.trim().toUpperCase();
    const exists = await this.productos.buscarPorSku(sku);
    if (exists) {
      throw new ConflictException(`Ya existe un producto con el SKU ${sku}`);
    }
    // Un perecedero siempre controla lotes (necesita fecha de vencimiento).
    // Un montaje también: cada entrada queda registrada como lote.
    const perishable = dto.perishable ?? false;
    const itemType = dto.itemType ?? 'product';
    const trackLots =
      perishable || itemType === 'assembly' ? true : (dto.trackLots ?? false);
    const created = await this.productos.crear({
      ...dto,
      sku,
      itemType,
      perishable,
      trackLots,
      salePrice: dto.salePrice,
      // Presentación de compra: pisa lo que trajo el spread ya normalizado.
      ...this.purchaseFields(dto.purchaseUnit, dto.purchaseFactor),
      // La fecha de vencimiento solo aplica a perecederos.
      expiresAt: perishable && dto.expiresAt ? new Date(dto.expiresAt) : undefined,
      categoryId: dto.categoryId || undefined,
      supplierId: dto.supplierId || undefined,
    });
    // Si nace con precio de venta, aparece de una vez en el POS.
    await this.syncCatalog(created);
    return created;
  }

  /**
   * Crea un producto retail con variantes: un padre (plantilla, no vendible) y
   * una fila hija por cada combinación de los ejes (producto cartesiano). Cada
   * hija es un Product normal con SKU/stock/precio propios, así que el resto del
   * sistema (stock, catálogo, POS) las trata como cualquier producto.
   */
  async createWithVariants(dto: CreateProductVariantsDto): Promise<{
    parent: ProductoData;
    variants: ProductoData[];
  }> {
    const prefix = dto.skuPrefix.trim().toUpperCase();
    if (!prefix) {
      throw new BadRequestException('El SKU base es obligatorio');
    }
    for (const axis of dto.axes) {
      const values = axis.values.map((v) => v.trim()).filter(Boolean);
      if (values.length === 0) {
        throw new BadRequestException(
          `El eje "${axis.name}" necesita al menos un valor`,
        );
      }
      axis.values = values;
    }

    // Combinaciones (producto cartesiano) de los valores de cada eje.
    const combos = cartesian(dto.axes.map((a) => a.values));

    // SKUs a crear: el del padre + uno por combinación. Se validan todos juntos
    // (entre sí y contra la base) antes de crear nada, para no dejar a medias.
    const childSkus = combos.map(
      (combo) => `${prefix}-${combo.map(slugToken).join('-')}`,
    );
    const allSkus = [prefix, ...childSkus];
    const dupInBatch = allSkus.find((s, i) => allSkus.indexOf(s) !== i);
    if (dupInBatch) {
      throw new BadRequestException(
        `Las combinaciones generan SKUs repetidos (${dupInBatch}); ajusta los valores`,
      );
    }
    const clash = await this.productos.buscarChoqueDeSku(allSkus);
    if (clash) {
      throw new ConflictException(`Ya existe un producto con el SKU ${clash.sku}`);
    }

    const categoryId = dto.categoryId || undefined;
    const supplierId = dto.supplierId || undefined;

    // Padre: plantilla que agrupa las variantes. No lleva precio de venta para
    // no venderse directo; guarda los ejes para la UI.
    const parent = await this.productos.crear({
      sku: prefix,
      itemType: 'product',
      name: dto.name.trim(),
      brand: dto.brand,
      supplier: dto.supplier,
      supplierId,
      description: dto.description,
      categoryId,
      unit: 'und',
      minStock: dto.minStock ?? 0,
      cost: dto.cost ?? 0,
      variantAxes: dto.axes.map((a) => ({ name: a.name, values: a.values })),
    });

    const variants = await Promise.all(
      combos.map((combo, i) => {
        const attrs: Record<string, string> = {};
        dto.axes.forEach((axis, idx) => {
          attrs[axis.name] = combo[idx] ?? '';
        });
        return this.productos.crear({
          sku: childSkus[i]!,
          itemType: 'product',
          name: `${dto.name.trim()} · ${combo.join(' / ')}`,
          brand: dto.brand,
          supplier: dto.supplier,
          supplierId,
          description: dto.description,
          categoryId,
          unit: 'und',
          minStock: dto.minStock ?? 0,
          cost: dto.cost ?? 0,
          salePrice: dto.salePrice,
          variantOf: parent.id,
          variantAttrs: attrs,
        });
      }),
    );

    // Cada variante con precio entra al POS (el padre-plantilla no se vende).
    for (const v of variants) {
      await this.syncCatalog(v);
    }

    return { parent, variants };
  }

  async update(id: string, dto: UpdateProductDto): Promise<ProductoData> {
    const product = await this.getOrFail(id);
    // `next` es la ficha tal como quedaría (para las reglas que miran varios
    // campos) y `cambios` solo lo que hay que escribir.
    const { next, cambios, poner } = this.cambiador(product);

    if (dto.sku) {
      const sku = dto.sku.trim().toUpperCase();
      const clash = await this.productos.buscarChoqueDeSku([sku], product.id);
      if (clash) {
        throw new ConflictException(`Ya existe un producto con el SKU ${sku}`);
      }
      poner('sku', sku);
    }

    if (dto.categoryId !== undefined) {
      if (dto.categoryId === '') {
        poner('categoryId', undefined);
      } else if (esIdValido(dto.categoryId)) {
        poner('categoryId', dto.categoryId);
      } else {
        throw new BadRequestException('categoryId inválido');
      }
    }

    if (dto.name !== undefined) poner('name', dto.name);
    if (dto.brand !== undefined) poner('brand', dto.brand);
    if (dto.supplier !== undefined) poner('supplier', dto.supplier || undefined);
    if (dto.supplierId !== undefined) {
      if (!dto.supplierId) {
        poner('supplierId', undefined);
      } else if (esIdValido(dto.supplierId)) {
        poner('supplierId', dto.supplierId);
      } else {
        throw new BadRequestException('supplierId inválido');
      }
    }
    if (dto.description !== undefined) poner('description', dto.description);
    if (dto.unit !== undefined) poner('unit', dto.unit);
    if (dto.barcode !== undefined) poner('barcode', dto.barcode);
    if (dto.weight !== undefined) poner('weight', dto.weight);
    // La presentación de compra se valida como PAR: si solo llega el factor,
    // tiene que seguir cuadrando con el nombre que el producto ya tenía. El
    // nombre vacío es la forma explícita de quitarla, y por eso se atiende
    // antes: mezclarlo con el factor viejo daría "falta el nombre".
    if (dto.purchaseUnit === '') {
      poner('purchaseUnit', undefined);
      poner('purchaseFactor', undefined);
    } else if (
      dto.purchaseUnit !== undefined ||
      dto.purchaseFactor !== undefined
    ) {
      const p = this.purchaseFields(
        dto.purchaseUnit ?? product.purchaseUnit,
        dto.purchaseFactor ?? product.purchaseFactor,
      );
      poner('purchaseUnit', p.purchaseUnit);
      poner('purchaseFactor', p.purchaseFactor);
    }
    if (dto.shelfLifeDays !== undefined) poner('shelfLifeDays', dto.shelfLifeDays);
    if (dto.expiresAt !== undefined) {
      if (dto.expiresAt === '') {
        poner('expiresAt', undefined);
      } else {
        const parsed = new Date(dto.expiresAt);
        if (Number.isNaN(parsed.getTime())) {
          throw new BadRequestException('Fecha de vencimiento inválida');
        }
        poner('expiresAt', parsed);
      }
    }
    if (dto.minStock !== undefined) poner('minStock', dto.minStock);
    if (dto.cost !== undefined) poner('cost', dto.cost);
    if (dto.salePrice !== undefined) poner('salePrice', dto.salePrice);
    if (dto.active !== undefined) poner('active', dto.active);
    if (dto.perishable !== undefined) poner('perishable', dto.perishable);
    if (dto.trackLots !== undefined) poner('trackLots', dto.trackLots);
    if (dto.itemType !== undefined) poner('itemType', dto.itemType);
    if (dto.isPackaging !== undefined) poner('isPackaging', dto.isPackaging);
    // Invariante: perecedero o montaje implica control de lotes.
    if (next.perishable || next.itemType === 'assembly') poner('trackLots', true);
    // Invariante: la fecha de vencimiento solo aplica a perecederos.
    if (!next.perishable) poner('expiresAt', undefined);

    const saved = await this.guardar(product.id, cambios);
    // Refleja el cambio en el POS: aparece si ganó precio/activo, desaparece si
    // lo perdió, y sincroniza nombre/SKU/categoría/precio del vendible.
    await this.syncCatalog(saved);
    return saved;
  }

  /**
   * Lleva la cuenta de los campos que cambian en una ficha: `poner` los anota
   * en `cambios` (lo que se escribe) y los refleja en `next` (cómo queda).
   * Un valor `undefined` quita el campo.
   */
  private cambiador(actual: ProductoData) {
    const next: ProductoData = { ...actual };
    const cambios: CambiosProducto = {};
    const poner = <K extends keyof CambiosProducto>(campo: K, valor: CambiosProducto[K]): void => {
      (next as unknown as Record<string, unknown>)[campo] = valor;
      cambios[campo] = valor;
    };
    return { next, cambios, poner };
  }

  /**
   * Importa (upsert) un lote de productos desde filas de CSV. Hace match por
   * SKU: si existe lo actualiza con los campos provistos, si no lo crea. La
   * categoría llega por NOMBRE y se resuelve o se crea al vuelo. Cada fila se
   * procesa de forma independiente: un error en una no aborta el resto, se
   * acumula en `errors` con el número de fila (2 = primera fila de datos).
   */
  async importProducts(
    rows: ImportProductRow[],
  ): Promise<ImportProductsResult> {
    const result: ImportProductsResult = {
      total: rows.length,
      created: 0,
      updated: 0,
      errors: [],
    };

    // Índice de categorías por nombre normalizado (se amplía si se crean nuevas).
    const categories = await this.categorias.listarTodas();
    const catByName = new Map<string, string>(
      categories.map((c) => [c.name.trim().toLowerCase(), c.id]),
    );

    const resolveCategory = async (
      name?: string,
    ): Promise<string | undefined> => {
      const clean = name?.trim();
      if (!clean) return undefined;
      const key = clean.toLowerCase();
      const found = catByName.get(key);
      if (found) return found;
      const created = await this.categorias.crear(clean);
      catByName.set(key, created.id);
      return created.id;
    };

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      if (!row) continue;
      const line = i + 2; // fila 1 = encabezado del CSV
      try {
        const sku = row.sku?.trim().toUpperCase();
        if (!sku) throw new Error('Falta el SKU');
        const name = row.name?.trim();

        const categoryId = await resolveCategory(row.category);
        const existing = await this.productos.buscarPorSku(sku);

        if (existing) {
          const { next, cambios, poner } = this.cambiador(existing);
          if (name) poner('name', name);
          if (row.itemType !== undefined) poner('itemType', row.itemType);
          if (row.isPackaging !== undefined)
            poner('isPackaging', row.isPackaging);
          if (row.brand !== undefined) poner('brand', row.brand || undefined);
          if (row.supplier !== undefined)
            poner('supplier', row.supplier || undefined);
          if (row.description !== undefined)
            poner('description', row.description || undefined);
          if (categoryId !== undefined) poner('categoryId', categoryId);
          if (row.unit !== undefined && row.unit.trim())
            poner('unit', row.unit.trim());
          if (row.barcode !== undefined)
            poner('barcode', row.barcode || undefined);
          if (row.weight !== undefined) poner('weight', row.weight);
          // Igual que en `update`: par nombre+factor, y nombre vacío = quitar.
          if (row.purchaseUnit === '') {
            poner('purchaseUnit', undefined);
            poner('purchaseFactor', undefined);
          } else if (
            row.purchaseUnit !== undefined ||
            row.purchaseFactor !== undefined
          ) {
            const p = this.purchaseFields(
              row.purchaseUnit ?? existing.purchaseUnit,
              row.purchaseFactor ?? existing.purchaseFactor,
            );
            poner('purchaseUnit', p.purchaseUnit);
            poner('purchaseFactor', p.purchaseFactor);
          }
          if (row.perishable !== undefined) poner('perishable', row.perishable);
          if (row.trackLots !== undefined) poner('trackLots', row.trackLots);
          if (row.shelfLifeDays !== undefined)
            poner('shelfLifeDays', row.shelfLifeDays);
          if (row.minStock !== undefined) poner('minStock', row.minStock);
          if (row.cost !== undefined) poner('cost', row.cost);
          if (row.salePrice !== undefined) poner('salePrice', row.salePrice);
          if (row.active !== undefined) poner('active', row.active);
          // Invariantes: perecedero/montaje ⇒ lotes; sin perecedero ⇒ sin venc.
          if (next.perishable || next.itemType === 'assembly')
            poner('trackLots', true);
          if (!next.perishable) poner('expiresAt', undefined);
          await this.syncCatalog(await this.guardar(existing.id, cambios));
          result.updated += 1;
        } else {
          if (!name) throw new Error('Falta el nombre para crear el producto');
          const perishable = row.perishable ?? false;
          const itemType = row.itemType ?? 'product';
          const trackLots =
            perishable || itemType === 'assembly'
              ? true
              : (row.trackLots ?? false);
          const created = await this.productos.crear({
            sku,
            itemType,
            isPackaging: row.isPackaging ?? false,
            name,
            brand: row.brand || undefined,
            supplier: row.supplier || undefined,
            description: row.description || undefined,
            categoryId,
            unit: row.unit?.trim() || 'und',
            barcode: row.barcode || undefined,
            weight: row.weight,
            ...this.purchaseFields(row.purchaseUnit, row.purchaseFactor),
            perishable,
            trackLots,
            shelfLifeDays: row.shelfLifeDays,
            minStock: row.minStock ?? 0,
            cost: row.cost ?? 0,
            salePrice: row.salePrice,
            active: row.active ?? true,
          });
          await this.syncCatalog(created);
          result.created += 1;
        }
      } catch (err) {
        result.errors.push({
          row: line,
          sku: row.sku?.trim().toUpperCase() ?? '',
          message: err instanceof Error ? err.message : 'Error desconocido',
        });
      }
    }

    return result;
  }

  // ─── Categorías ────────────────────────────────────────────────────────────

  listCategories(): Promise<CategoriaProductoData[]> {
    return this.categorias.listarActivas();
  }

  private async getCategoryOrFail(id: string): Promise<CategoriaProductoData> {
    const category = await this.categorias.buscarPorId(id);
    if (!category) throw new NotFoundException('Categoría no encontrada');
    return category;
  }

  async createCategory(dto: CreateCategoryDto): Promise<CategoriaProductoData> {
    const name = dto.name.trim();
    const exists = await this.categorias.buscarPorNombre(name);
    if (exists) {
      if (!exists.active) {
        return (await this.categorias.actualizar(exists.id, { active: true })) ?? exists;
      }
      throw new ConflictException(`Ya existe la categoría "${name}"`);
    }
    return this.categorias.crear(name);
  }

  async updateCategory(
    id: string,
    dto: CreateCategoryDto,
  ): Promise<CategoriaProductoData> {
    const category = await this.getCategoryOrFail(id);
    const name = dto.name.trim();
    const clash = await this.categorias.buscarPorNombre(name, category.id);
    if (clash) throw new ConflictException(`Ya existe la categoría "${name}"`);
    const saved = await this.categorias.actualizar(category.id, { name });
    if (!saved) throw new NotFoundException('Categoría no encontrada');
    return saved;
  }

  /** Elimina la categoría; si algún ítem la usa, exige reasignarlos antes. */
  async deleteCategory(id: string): Promise<void> {
    const category = await this.getCategoryOrFail(id);
    const inUse = await this.productos.contarConCategoria(category.id);
    if (inUse > 0) {
      throw new ConflictException(
        `La categoría tiene ${contar(inUse, 'producto asignado', 'productos asignados')}; pásalos a otra categoría primero`,
      );
    }
    await this.categorias.eliminar(category.id);
  }
}
