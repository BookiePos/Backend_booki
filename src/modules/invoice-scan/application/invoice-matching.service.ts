import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ProductsService } from '../../inventory/application/products.service';
import { SuppliersService } from '../../suppliers/application/suppliers.service';
import { ProductDocument } from '../../inventory/infrastructure/schemas/product.schema';
import {
  SupplierItemAlias,
  SupplierItemAliasDocument,
} from '../infrastructure/schemas/supplier-item-alias.schema';
import { ExtractedInvoice, ExtractedLine } from '../domain/invoice-extraction';
import { normalizeText } from '../domain/text-normalize';
import { productSimilarity } from '../../inventory/domain/product-similarity';
import { proposeLineTarget } from '../domain/line-classification';
import { contenidoDesdeTexto } from '../domain/contenido-texto';
import {
  LineTarget,
  NAME_MATCH_THRESHOLD,
} from '../domain/invoice-scan.constants';

export interface SupplierMatch {
  supplierId?: string;
  supplierName?: string;
  /** matched = existe por NIT · new = hay datos para crearlo · unknown = ni eso. */
  mode: 'matched' | 'new' | 'unknown';
}

export interface LineMatch {
  lineIndex: number;
  target: LineTarget;
  productId?: string;
  createProduct: boolean;
  matchedBy: 'alias' | 'barcode' | 'sku' | 'name' | 'none';
  /** Motivo legible, para explicarle a la persona por qué se propuso esto. */
  reason: string;
  /**
   * Cuánto trae una unidad del renglón, en la unidad de consumo del producto.
   * De un nombre ya aprendido ('alias') o leído del texto ('texto').
   */
  contenido?: number;
  contenidoFuente?: 'alias' | 'texto';
}

/** Nombre aprendido: a qué producto va y cuánto trae una unidad. */
interface AliasAprendido {
  productId: string;
  contenido?: number;
}

/**
 * Empareja lo que dice la factura con lo que ya existe en la empresa.
 *
 * Todo lo que produce es una **propuesta**: la pantalla de revisión la muestra
 * marcada y la persona confirma o corrige. Por eso el criterio es conservador:
 * ante la duda, proponer "crear nuevo" en vez de adivinar. Emparejar mal suma
 * stock al producto equivocado y descuadra dos inventarios de una vez; no
 * emparejar solo cuesta un clic.
 */
@Injectable()
export class InvoiceMatchingService {
  constructor(
    private readonly products: ProductsService,
    private readonly suppliers: SuppliersService,
    @InjectModel(SupplierItemAlias.name)
    private readonly aliases: Model<SupplierItemAliasDocument>,
  ) {}

  /** Busca el proveedor por el documento leído en la factura. */
  async matchSupplier(draft: ExtractedInvoice): Promise<SupplierMatch> {
    const { name, docNumber, docType } = draft.supplier;
    if (docNumber) {
      const found = await this.suppliers.findByDocNumber(
        docType ?? 'NIT',
        docNumber,
      );
      if (found) {
        return {
          supplierId: found.id as string,
          supplierName: found.name,
          mode: 'matched',
        };
      }
    }
    // Sin coincidencia: si al menos hay nombre, la interfaz ofrece crearlo con
    // lo leído; si no, toca elegirlo a mano.
    return { supplierName: name, mode: name ? 'new' : 'unknown' };
  }

  /**
   * Propone destino y producto para cada renglón.
   *
   * Orden de preferencia: alias aprendido → código de barras → SKU → nombre.
   * El alias va primero porque es la única señal que ya validó una persona.
   */
  async matchLines(
    lines: ExtractedLine[],
    supplierId?: string,
  ): Promise<LineMatch[]> {
    const catalog = await this.products.list();
    const aliasMap = await this.aliasMap(supplierId);
    const porId = new Map(catalog.map((p) => [p.id as string, p]));

    const propuestas = this.proponer(lines, catalog, aliasMap);
    // El tamaño de lo que vende este proveedor: el que ya confirmó una
    // persona manda; si no hay, se lee del texto ("2.5KG") como propuesta.
    return propuestas.map((m) => {
      if (m.target !== 'inventory' || !m.productId) return m;
      const aprendido =
        m.matchedBy === 'alias'
          ? aliasMap.get(normalizeText(lines[m.lineIndex]?.description ?? ''))
          : undefined;
      if (aprendido?.contenido) {
        return {
          ...m,
          contenido: aprendido.contenido,
          contenidoFuente: 'alias' as const,
        };
      }
      const producto = porId.get(m.productId);
      const leido = producto
        ? contenidoDesdeTexto(
            lines[m.lineIndex]?.description ?? '',
            producto.unit,
          )
        : undefined;
      return leido
        ? { ...m, contenido: leido, contenidoFuente: 'texto' as const }
        : m;
    });
  }

  private proponer(
    lines: ExtractedLine[],
    catalog: ProductDocument[],
    aliasMap: Map<string, AliasAprendido>,
  ): LineMatch[] {
    const bySku = new Map<string, ProductDocument>();
    const byBarcode = new Map<string, ProductDocument[]>();
    for (const product of catalog) {
      bySku.set(product.sku.toUpperCase(), product);
      if (product.barcode) {
        const list = byBarcode.get(product.barcode) ?? [];
        list.push(product);
        byBarcode.set(product.barcode, list);
      }
    }

    return lines.map((line, lineIndex) => {
      const proposal = proposeLineTarget(line);
      if (proposal.target !== 'inventory') {
        return {
          lineIndex,
          target: proposal.target,
          createProduct: false,
          matchedBy: 'none' as const,
          reason: proposal.reason,
        };
      }

      const alias = aliasMap.get(normalizeText(line.description));
      if (alias) {
        return {
          lineIndex,
          target: 'inventory',
          productId: alias.productId,
          createProduct: false,
          matchedBy: 'alias',
          reason: 'Ya habías emparejado esta línea de este proveedor',
        };
      }

      if (line.barcode) {
        const candidates = byBarcode.get(line.barcode.trim()) ?? [];
        // El índice de barcode NO es único en el repo: con más de un candidato
        // no hay forma de saber cuál es, así que se baja al siguiente criterio.
        const single = candidates.length === 1 ? candidates[0] : undefined;
        if (single) {
          return {
            lineIndex,
            target: 'inventory',
            productId: single.id as string,
            createProduct: false,
            matchedBy: 'barcode',
            reason: `Código de barras ${line.barcode}`,
          };
        }
      }

      if (line.code) {
        const bySkuHit = bySku.get(line.code.trim().toUpperCase());
        if (bySkuHit) {
          return {
            lineIndex,
            target: 'inventory',
            productId: bySkuHit.id as string,
            createProduct: false,
            matchedBy: 'sku',
            reason: `SKU ${bySkuHit.sku}`,
          };
        }
      }

      const best = bestByName(catalog, line.description);
      if (best) {
        return {
          lineIndex,
          target: 'inventory',
          productId: best.product.id as string,
          createProduct: false,
          matchedBy: 'name',
          reason: `Se parece a "${best.product.name}"`,
        };
      }

      return {
        lineIndex,
        target: 'inventory',
        createProduct: true,
        matchedBy: 'none',
        reason: 'No existe en el inventario: se creará',
      };
    });
  }

  /**
   * Recuerda que este proveedor llama así a este producto. Se invoca al
   * aplicar: a partir de la segunda factura, esa línea se empareja sola.
   */
  async rememberAlias(
    supplierId: string,
    rawText: string,
    productId: string,
    contenido?: number,
  ): Promise<void> {
    const normalized = normalizeText(rawText);
    if (!normalized) return;
    const set: Record<string, unknown> = {
      productId: new Types.ObjectId(productId),
      lastUsedAt: new Date(),
    };
    // Solo se guarda un contenido confirmado: un renglón sin contenido no
    // borra el que ya se había aprendido (pudo venir en unidad de consumo).
    if (contenido && contenido > 0) set.contenido = contenido;
    await this.aliases
      .updateOne(
        { supplierId: new Types.ObjectId(supplierId), rawText: normalized },
        {
          $set: set,
          $setOnInsert: { textoOriginal: rawText.trim() },
          $inc: { hits: 1 },
        },
        { upsert: true },
      )
      .exec();
  }

  // ─── Nombres del proveedor, a mano ─────────────────────────────────────────
  //
  // Hasta ahora solo se aprendían al aplicar una factura por foto, y un cruce
  // mal hecho no se podía deshacer desde ninguna pantalla. Con esto se ven en
  // la ficha del insumo, se corrigen y se cargan sin esperar la primera
  // factura (el paso de proveedores de la implementación guiada).

  /** Nombres del proveedor, de un insumo o de un proveedor. */
  async listarNombres(filtro: { productId?: string; supplierId?: string }) {
    const query: Record<string, unknown> = {};
    if (filtro.productId)
      query.productId = this.oid(filtro.productId, 'insumo');
    if (filtro.supplierId)
      query.supplierId = this.oid(filtro.supplierId, 'proveedor');
    const filas = await this.aliases
      .find(query)
      .sort({ lastUsedAt: -1, updatedAt: -1 })
      .limit(500)
      .lean()
      .exec();
    const proveedores = new Map<string, string>();
    for (const id of new Set(filas.map((f) => f.supplierId.toString()))) {
      const s = await this.suppliers.getOrFail(id).catch(() => null);
      if (s) proveedores.set(id, s.name);
    }
    return filas.map((f) => ({
      id: f._id.toString(),
      supplierId: f.supplierId.toString(),
      supplierName:
        proveedores.get(f.supplierId.toString()) ?? 'Proveedor borrado',
      productId: f.productId.toString(),
      texto: f.textoOriginal || f.rawText,
      contenido: f.contenido ?? null,
      veces: f.hits ?? 0,
      ultimaVez: f.lastUsedAt ?? null,
    }));
  }

  async crearNombre(dto: {
    supplierId: string;
    texto: string;
    productId: string;
    contenido?: number;
  }) {
    const rawText = normalizeText(dto.texto);
    if (!rawText)
      throw new BadRequestException(
        'Escribe el nombre como viene en la factura.',
      );
    await this.suppliers.getOrFail(dto.supplierId);
    await this.products.getOrFail(dto.productId);
    const supplierId = this.oid(dto.supplierId, 'proveedor');
    const existe = await this.aliases.findOne({ supplierId, rawText }).exec();
    if (existe) {
      throw new ConflictException(
        'Ese proveedor ya tiene ese nombre enlazado a un insumo. Corrígelo en vez de crear otro.',
      );
    }
    const creado = await this.aliases.create({
      supplierId,
      rawText,
      textoOriginal: dto.texto.trim(),
      productId: this.oid(dto.productId, 'insumo'),
      contenido: dto.contenido,
      hits: 0,
    });
    return { id: creado.id as string };
  }

  async actualizarNombre(
    id: string,
    dto: { productId?: string; contenido?: number | null },
  ) {
    const fila = await this.aliases.findById(this.oid(id, 'nombre')).exec();
    if (!fila)
      throw new NotFoundException('Ese nombre del proveedor ya no existe.');
    if (dto.productId) {
      await this.products.getOrFail(dto.productId);
      fila.productId = this.oid(dto.productId, 'insumo');
    }
    if (dto.contenido !== undefined)
      fila.contenido = dto.contenido ?? undefined;
    await fila.save();
    return { id };
  }

  async borrarNombre(id: string) {
    const r = await this.aliases
      .deleteOne({ _id: this.oid(id, 'nombre') })
      .exec();
    if (r.deletedCount === 0)
      throw new NotFoundException('Ese nombre del proveedor ya no existe.');
    return { id };
  }

  private oid(id: string, que: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException(`Identificador de ${que} inválido.`);
    return new Types.ObjectId(id);
  }

  private async aliasMap(
    supplierId?: string,
  ): Promise<Map<string, AliasAprendido>> {
    if (!supplierId || !Types.ObjectId.isValid(supplierId)) return new Map();
    const rows = await this.aliases
      .find({ supplierId: new Types.ObjectId(supplierId) })
      .exec();
    return new Map(
      rows.map((r) => [
        r.rawText,
        {
          productId: r.productId.toString(),
          contenido: r.contenido ?? undefined,
        },
      ]),
    );
  }
}

/**
 * Ventaja mínima del mejor candidato sobre el segundo para emparejar solo.
 *
 * Con dos productos igual de parecidos ("Arroz Diana 500 g" y "Arroz Diana
 * 1 kg" para "ARROZ DIANA") elegir uno sería adivinar, y emparejar mal
 * descuadra dos inventarios. Ahí se deja para que la persona elija entre las
 * sugerencias de la pantalla de revisión.
 */
const NAME_MATCH_MARGIN = 0.1;

/** Mejor candidato por nombre, o null si no hay uno claro. */
function bestByName(
  catalog: ProductDocument[],
  description: string,
): { product: ProductDocument; score: number } | null {
  const ranked = catalog
    .map((product) => ({
      product,
      score: productSimilarity(description, product.name),
    }))
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => b.score - a.score);
  const [best, second] = ranked;
  if (!best || best.score < NAME_MATCH_THRESHOLD) return null;
  if (second && best.score - second.score < NAME_MATCH_MARGIN) return null;
  return best;
}
