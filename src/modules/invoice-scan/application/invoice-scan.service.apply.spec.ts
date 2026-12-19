import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';

// SWC emite `Object` como metadata para los @Prop() con uniones de literales y
// @nestjs/mongoose revienta al importar los esquemas. Aquí los modelos van
// mockeados. Mismo patrón que `sales/application/orders.service.checkout.spec.ts`.
vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: {
      createForClass: () => ({ index: () => undefined, pre: () => undefined }),
    },
  };
});

import { InvoiceScanService } from './invoice-scan.service';
import { TenantContext } from '../../../shared/tenancy/tenant-context';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import type { ExtractedInvoice } from '../domain/invoice-extraction';
import type {
  AppliedRefs,
  LineDecision,
} from '../infrastructure/schemas/invoice-scan.schema';

/**
 * Aplicar una factura es la operación irreversible del módulo: crea productos,
 * mueve inventario, genera cuenta por pagar y postea asientos.
 *
 * Lo que se protege aquí:
 *  1. que la mercancía vaya por el circuito de compra y solo lo no inventariable
 *     acabe en gastos;
 *  2. que una factura mal formada se rechace ENTERA y con un mensaje concreto,
 *     en vez de aplicarse a medias;
 *  3. que un reintento no duplique lo ya creado.
 *
 * El servicio se instancia directamente con dependencias mockeadas. El
 * constructor es: (scans, extractor, matching, storage, businesses, suppliers,
 * products, purchasing, finance).
 */
describe('InvoiceScanService.apply', () => {
  /** Id de la orden de compra que devuelve el servicio de compras (cadena de Mongo). */
  const PO_ID = new Types.ObjectId().toString();
  const sedeId = new Types.ObjectId().toString();
  const supplierId = new Types.ObjectId();
  const productId = new Types.ObjectId();
  const categoryId = new Types.ObjectId();
  const ctx = { businessId: 'b1', dbName: 'biz_b1' };

  // El Dueño: ve todas las sedes (las facturas se filtran por sede, ítem 3.10).
  const user = {
    userId: 'u1',
    email: 'due@negocio.com',
    role: 'owner',
    permissions: [],
    sedeIds: [],
  } as unknown as JwtUser;

  /** Factura del ejemplo: dos productos y un flete. */
  // Tipados con las clases reales: así los tests pueden tocar los campos opcionales
  // (code, inPurchaseUnits, purchaseOrderId...) que el servicio sí lee.
  function draft(): ExtractedInvoice {
    return {
      supplier: {
        name: 'Distribuidora El Sol',
        docNumber: '900123456',
        docType: 'NIT',
      },
      invoice: {
        number: 'FV-4821',
        issueDate: '2026-08-30',
        paymentTerms: 'credito',
      },
      lines: [
        {
          description: 'Gaseosa 350 ml',
          qty: 24,
          unitCost: 1200,
          ivaRate: 19,
          lineTotal: 28800,
        },
        {
          description: 'Arroz 500 g',
          qty: 10,
          unitCost: 2500,
          ivaRate: 5,
          lineTotal: 25000,
        },
        { description: 'Transporte', lineTotal: 15000 },
      ],
      totals: { total: 68800 },
    };
  }

  function makeScan(overrides: Record<string, unknown> = {}) {
    return {
      id: new Types.ObjectId().toString(),
      _id: new Types.ObjectId(),
      status: 'extracted',
      draft: draft(),
      supplierId: supplierId as Types.ObjectId | undefined,
      sedeId: new Types.ObjectId(sedeId) as Types.ObjectId | undefined,
      lineDecisions: <Partial<LineDecision>[]>[
        { lineIndex: 0, target: 'inventory', productId, createProduct: false },
        {
          lineIndex: 1,
          target: 'inventory',
          createProduct: true,
          newProduct: {
            sku: 'ARROZ-500',
            itemType: 'ingredient',
            name: 'Arroz Diana 500 g',
            unit: 'und',
            categoryId: new Types.ObjectId(),
            cost: 2500,
            minStock: 0,
            salePrice: 3500,
            reviewed: true,
          },
        },
        { lineIndex: 2, target: 'expense', categoryId, createProduct: false },
      ],
      appliedTo: {
        expenseIds: [],
        createdProductIds: [],
      } as Partial<AppliedRefs>,
      history: [],
      pages: [],
      save: vi.fn().mockResolvedValue(undefined),
      markModified: vi.fn(),
      ...overrides,
    };
  }

  function makeDeps(scan: ReturnType<typeof makeScan>) {
    return {
      scans: {
        findById: vi
          .fn()
          .mockReturnValue({ exec: vi.fn().mockResolvedValue(scan) }),
      },
      extractor: { model: 'test', enabled: true, extract: vi.fn() },
      matching: { rememberAlias: vi.fn().mockResolvedValue(undefined) },
      storage: { upload: vi.fn(), remove: vi.fn() },
      businesses: { consumeScan: vi.fn() },
      suppliers: {
        findByDocNumber: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
        getOrFail: vi.fn().mockResolvedValue({ name: 'Distribuidora El Sol' }),
      },
      products: {
        create: vi
          .fn()
          .mockResolvedValue({ id: new Types.ObjectId().toString() }),
        getOrFail: vi.fn().mockResolvedValue({ perishable: false }),
      },
      purchasing: {
        create: vi.fn().mockResolvedValue({
          id: PO_ID,
          _id: PO_ID,
        }),
        // Orden recién creada: nada recibido todavía.
        get: vi.fn().mockResolvedValue({
          id: 'po1',
          lines: [{ qtyReceived: 0 }],
        }),
        receive: vi.fn().mockResolvedValue(undefined),
      },
      finance: {
        createExpense: vi.fn().mockResolvedValue({ _id: new Types.ObjectId() }),
      },
    };
  }

  function makeService(deps: ReturnType<typeof makeDeps>) {
    return new InvoiceScanService(
      deps.scans as never,
      deps.extractor as never,
      deps.matching as never,
      deps.storage as never,
      deps.businesses as never,
      deps.suppliers as never,
      deps.products as never,
      deps.purchasing as never,
      deps.finance as never,
    );
  }

  let scan: ReturnType<typeof makeScan>;
  let deps: ReturnType<typeof makeDeps>;
  let service: InvoiceScanService;

  beforeEach(() => {
    scan = makeScan();
    deps = makeDeps(scan);
    service = makeService(deps);
  });

  it('la mercancía va por la orden de compra y el flete a gastos', async () => {
    await TenantContext.run(ctx, () => service.apply(scan.id, user));

    // Compra: solo las dos líneas de mercancía, con su código de impuesto.
    const order = deps.purchasing.create.mock.calls[0]![0] as {
      sedeId: string;
      lines: {
        description: string;
        qty: number;
        unitCost: number;
        taxCode: string;
      }[];
    };
    expect(order.sedeId).toBe(sedeId);
    expect(order.lines).toHaveLength(2);
    expect(order.lines[0]).toMatchObject({
      description: 'Gaseosa 350 ml',
      qty: 24,
      unitCost: 1200,
      taxCode: 'IVA_19',
    });
    expect(order.lines[1]?.taxCode).toBe('IVA_5');

    // Recepción: es lo que mete el stock, crea la CxP y postea el asiento.
    const receipt = deps.purchasing.receive.mock.calls[0]![1] as {
      generatePayable: boolean;
      docNumber: string;
      lines: { lineIndex: number; qty: number }[];
    };
    expect(receipt.generatePayable).toBe(true);
    expect(receipt.docNumber).toBe('FV-4821');
    expect(receipt.lines).toEqual([
      { lineIndex: 0, qty: 24 },
      { lineIndex: 1, qty: 10 },
    ]);

    // Gasto: solo el transporte.
    expect(deps.finance.createExpense).toHaveBeenCalledTimes(1);
    const expense = deps.finance.createExpense.mock.calls[0]![0] as {
      concept: string;
      amount: number;
      status: string;
    };
    expect(expense).toMatchObject({
      concept: 'Transporte',
      amount: 15000,
      status: 'payable',
    });

    expect(scan.status).toBe('applied');
  });

  it('de contado, la recepción y el gasto salen del medio con que se pagó (ítem 1.4)', async () => {
    const contado = makeScan({
      draft: {
        ...draft(),
        invoice: { ...draft().invoice, paymentTerms: 'contado' },
      },
    });
    const d = makeDeps(contado);
    await TenantContext.run(ctx, () =>
      makeService(d).apply(contado.id, user, { paymentMethod: 'transfer' }),
    );

    const receipt = d.purchasing.receive.mock.calls[0]![1] as {
      generatePayable: boolean;
      paymentMethod?: string;
    };
    expect(receipt.generatePayable).toBe(false);
    expect(receipt.paymentMethod).toBe('transfer');
    const expense = d.finance.createExpense.mock.calls[0]![0] as {
      status: string;
      paymentMethod?: string;
    };
    expect(expense).toMatchObject({
      status: 'paid',
      paymentMethod: 'transfer',
    });
  });

  it('crea el producto nuevo con lo que se completó en la revisión', async () => {
    await TenantContext.run(ctx, () => service.apply(scan.id, user));

    expect(deps.products.create).toHaveBeenCalledTimes(1);
    const created = deps.products.create.mock.calls[0]![0] as {
      sku: string;
      name: string;
      cost: number;
      salePrice: number;
    };
    // El nombre y el precio de venta los puso la persona; el costo, la factura.
    expect(created).toMatchObject({
      sku: 'ARROZ-500',
      name: 'Arroz Diana 500 g',
      salePrice: 3500,
      cost: 2500,
    });
    expect(scan.appliedTo.createdProductIds).toHaveLength(1);
  });

  it('el producto nuevo nace con su presentación y su renglón entra en bultos', async () => {
    // La factura viene en lo que el proveedor despacha. Desde que la ficha de
    // la revisión pide la presentación, un producto que nace con esta misma
    // factura ya sabe cuánto trae un bulto: se crea en el paso 2, antes de que
    // la orden de compra lo consulte en el 3.
    Object.assign(scan.lineDecisions[1]!.newProduct as object, {
      unit: 'g',
      purchaseUnit: 'bulto',
      purchaseFactor: 25000,
    });
    scan.lineDecisions[1]!.inPurchaseUnits = true;

    await TenantContext.run(ctx, () => service.apply(scan.id, user));

    expect(deps.products.create.mock.calls[0]![0]).toMatchObject({
      purchaseUnit: 'bulto',
      purchaseFactor: 25000,
    });
    const order = deps.purchasing.create.mock.calls[0]![0] as {
      lines: { inPurchaseUnits?: boolean }[];
    };
    expect(order.lines[1]?.inPurchaseUnits).toBe(true);
  });

  it('sin presentación en la ficha, el renglón nuevo no puede venir en bultos', async () => {
    // Sin cuánto trae un bulto no hay conversión posible: 10 entrarían como 10
    // de la unidad que se le acabe de poner. Se ignora la marca en vez de
    // inventar un factor.
    scan.lineDecisions[1]!.inPurchaseUnits = true;

    await TenantContext.run(ctx, () => service.apply(scan.id, user));

    const order = deps.purchasing.create.mock.calls[0]![0] as {
      lines: { inPurchaseUnits?: boolean }[];
    };
    expect(order.lines[1]?.inPurchaseUnits).toBeUndefined();
  });

  it('una presentación sin contenido frena la factura entera', async () => {
    Object.assign(scan.lineDecisions[1]!.newProduct as object, {
      purchaseUnit: 'bulto',
    });

    await expect(
      TenantContext.run(ctx, () => service.apply(scan.id, user)),
    ).rejects.toThrow(/cuánto trae un bulto/);
    expect(deps.products.create).not.toHaveBeenCalled();
  });

  it('pide el SKU cuando el producto es nuevo y la factura no trae código', async () => {
    // Sin código en la factura ni ficha completada no hay SKU: antes se
    // generaba uno tipo FAC-XYZ que quedaba para siempre en el catálogo.
    scan.lineDecisions[1]!.newProduct = undefined;

    await expect(
      TenantContext.run(ctx, () => service.apply(scan.id, user)),
    ).rejects.toThrow(/SKU/);
    expect(deps.products.create).not.toHaveBeenCalled();
    expect(deps.purchasing.create).not.toHaveBeenCalled();
  });

  it('no toma el código de la factura como SKU sin que la persona lo confirme', async () => {
    // Antes el código impreso se usaba directo. Ahora el SKU sale de la ficha
    // revisada: la pantalla lo propone desde ese código y alguien lo confirma.
    Object.assign(scan.lineDecisions[1]!.newProduct as object, {
      sku: undefined,
    });
    scan.draft.lines[1]!.code = 'ARZ-500';

    await expect(
      TenantContext.run(ctx, () => service.apply(scan.id, user)),
    ).rejects.toThrow(/SKU/);
    expect(deps.products.create).not.toHaveBeenCalled();
  });

  it('el tamaño del renglón viaja a la compra y se aprende con el nombre', async () => {
    // "GASEOSA 350 ML X12": el proveedor vende pacas de 12 aunque la ficha
    // no tenga presentación. El tamaño es del renglón, no del producto.
    scan.lineDecisions[0]!.inPurchaseUnits = true;
    scan.lineDecisions[0]!.contenido = 12;

    await TenantContext.run(ctx, () => service.apply(scan.id, user));

    const order = deps.purchasing.create.mock.calls[0]![0] as {
      lines: { inPurchaseUnits?: boolean; purchaseFactor?: number }[];
    };
    expect(order.lines[0]).toMatchObject({
      inPurchaseUnits: true,
      purchaseFactor: 12,
    });
    expect(deps.matching.rememberAlias).toHaveBeenCalledWith(
      supplierId.toString(),
      'Gaseosa 350 ml',
      productId.toString(),
      12,
    );
  });

  it('aprende el alias para que la próxima factura empareje sola', async () => {
    await TenantContext.run(ctx, () => service.apply(scan.id, user));
    expect(deps.matching.rememberAlias).toHaveBeenCalledWith(
      supplierId.toString(),
      'Gaseosa 350 ml',
      productId.toString(),
      undefined,
    );
  });

  it('rechaza la factura entera si una cantidad no es entera, sin tocar nada', async () => {
    scan.draft.lines[0]!.qty = 2.5;

    await expect(
      TenantContext.run(ctx, () => service.apply(scan.id, user)),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(deps.purchasing.create).not.toHaveBeenCalled();
    expect(deps.products.create).not.toHaveBeenCalled();
    expect(deps.finance.createExpense).not.toHaveBeenCalled();
  });

  it('exige categoría en la línea de gasto antes de aplicar nada', async () => {
    scan.lineDecisions[2]!.categoryId = undefined;

    await expect(
      TenantContext.run(ctx, () => service.apply(scan.id, user)),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(deps.purchasing.create).not.toHaveBeenCalled();
  });

  it('exige sede: sin ella la mercancía no sabría dónde entrar', async () => {
    scan.sedeId = undefined;
    await expect(
      TenantContext.run(ctx, () => service.apply(scan.id, user)),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('un reintento no vuelve a crear la orden ni los gastos', async () => {
    // Estado de un intento anterior que murió después de crear la compra.
    scan.appliedTo.purchaseOrderId = new Types.ObjectId();
    scan.appliedTo.supplierId = supplierId;
    scan.lineDecisions[1]!.productId = new Types.ObjectId();
    scan.lineDecisions[1]!.createProduct = false;
    // Las dos mercancías completas (24 gaseosas y 10 arroces).
    deps.purchasing.get.mockResolvedValue({
      id: 'po1',
      lines: [{ qtyReceived: 24 }, { qtyReceived: 10 }],
    });

    await TenantContext.run(ctx, () => service.apply(scan.id, user));

    expect(deps.purchasing.create).not.toHaveBeenCalled();
    expect(deps.purchasing.receive).not.toHaveBeenCalled();
    expect(deps.products.create).not.toHaveBeenCalled();
    // Los gastos sí faltaban: esos se crean ahora.
    expect(deps.finance.createExpense).toHaveBeenCalledTimes(1);
    expect(scan.status).toBe('applied');
  });

  it('si la recepción falló, el reintento la completa sin crear otra orden', async () => {
    // Antes, con la orden ya creada, el reintento se saltaba también la
    // recepción y la factura quedaba aplicada sin entrar nada al inventario.
    scan.appliedTo.purchaseOrderId = new Types.ObjectId();
    scan.appliedTo.supplierId = supplierId;
    scan.lineDecisions[1]!.productId = new Types.ObjectId();
    scan.lineDecisions[1]!.createProduct = false;

    await TenantContext.run(ctx, () => service.apply(scan.id, user));

    expect(deps.purchasing.create).not.toHaveBeenCalled();
    expect(deps.purchasing.receive).toHaveBeenCalledTimes(1);
  });

  it('si entró una parte, el reintento recibe solo lo que faltó', async () => {
    // Dos renglones de mercancía: el primero entró en el intento anterior y el
    // segundo falló. Antes, con algo recibido, el reintento no recibía nada y
    // el segundo se quedaba fuera del inventario para siempre.
    scan.appliedTo.purchaseOrderId = new Types.ObjectId();
    scan.appliedTo.supplierId = supplierId;
    scan.lineDecisions[1]!.productId = new Types.ObjectId();
    scan.lineDecisions[1]!.createProduct = false;
    deps.purchasing.get.mockResolvedValue({
      id: 'po1',
      lines: [{ qtyReceived: 24 }, { qtyReceived: 0 }],
    });

    await TenantContext.run(ctx, () => service.apply(scan.id, user));

    expect(deps.purchasing.receive).toHaveBeenCalledTimes(1);
    const recepcion = deps.purchasing.receive.mock.calls[0]![1] as {
      lines: { lineIndex: number; qty: number }[];
    };
    expect(recepcion.lines).toEqual([
      expect.objectContaining({ lineIndex: 1, qty: 10 }),
    ]);
  });

  it('un perecedero sin vencimiento frena la factura antes de crear nada', async () => {
    deps.products.getOrFail.mockResolvedValue({ perishable: true });

    await expect(
      TenantContext.run(ctx, () => service.apply(scan.id, user)),
    ).rejects.toThrow(/vencimiento/);
    expect(deps.purchasing.create).not.toHaveBeenCalled();
  });

  it('el vencimiento del renglón llega al lote', async () => {
    deps.products.getOrFail.mockResolvedValue({ perishable: true });
    scan.lineDecisions[0]!.expiresAt = '2026-12-20';
    scan.lineDecisions[1]!.expiresAt = '2026-12-21';

    await TenantContext.run(ctx, () => service.apply(scan.id, user));

    const recepcion = deps.purchasing.receive.mock.calls[0]![1] as {
      lines: { expiresAt?: string }[];
    };
    expect(recepcion.lines[0]?.expiresAt).toBe('2026-12-20');
  });

  it('una factura ya aplicada se devuelve tal cual, sin repetir nada', async () => {
    scan.status = 'applied';
    await TenantContext.run(ctx, () => service.apply(scan.id, user));
    expect(deps.purchasing.create).not.toHaveBeenCalled();
    expect(deps.finance.createExpense).not.toHaveBeenCalled();
  });

  it('crea el proveedor cuando la factura trae uno que no existe', async () => {
    scan.supplierId = undefined;
    deps.suppliers.create.mockResolvedValue({ id: supplierId.toString() });

    await TenantContext.run(ctx, () => service.apply(scan.id, user));

    expect(deps.suppliers.findByDocNumber).toHaveBeenCalledWith(
      'NIT',
      '900123456',
    );
    const created = deps.suppliers.create.mock.calls[0]![0] as {
      name: string;
      docNumber: string;
    };
    expect(created).toMatchObject({
      name: 'Distribuidora El Sol',
      docNumber: '900123456',
    });
  });

  it('paga de contado cuando la factura lo dice: sin cuenta por pagar', async () => {
    scan.draft.invoice.paymentTerms = 'contado';

    await TenantContext.run(ctx, () => service.apply(scan.id, user));

    const receipt = deps.purchasing.receive.mock.calls[0]![1] as {
      generatePayable: boolean;
    };
    expect(receipt.generatePayable).toBe(false);
    const expense = deps.finance.createExpense.mock.calls[0]![0] as {
      status: string;
    };
    expect(expense.status).toBe('paid');
  });

  it('frena un unitario que no cuadra con el total del renglón, sin tocar nada', async () => {
    // Separadores mal leídos: 1.200 entró como 1.200.000 con el total en 28.800.
    scan.draft.lines[0]!.unitCost = 1_200_000;

    await expect(
      TenantContext.run(ctx, () => service.apply(scan.id, user)),
    ).rejects.toThrow(/no cuadra/);
    expect(deps.purchasing.create).not.toHaveBeenCalled();
    expect(deps.products.create).not.toHaveBeenCalled();
  });

  it('crea el producto nuevo con el tipo que eligió la persona', async () => {
    await TenantContext.run(ctx, () => service.apply(scan.id, user));

    expect(deps.products.create.mock.calls[0]?.[0]).toMatchObject({
      itemType: 'ingredient',
    });
  });

  it('exige elegir si el producto nuevo es Producto o Montaje, sin tocar nada', async () => {
    // De una foto no se sabe. Creado a ciegas quedaba con el tipo por defecto.
    scan.lineDecisions[1]!.newProduct = {
      sku: 'ARROZ-500',
      name: 'Arroz Diana 500 g',
    } as never;

    await expect(
      TenantContext.run(ctx, () => service.apply(scan.id, user)),
    ).rejects.toThrow(/Producto o Montaje/);
    expect(deps.products.create).not.toHaveBeenCalled();
    expect(deps.purchasing.create).not.toHaveBeenCalled();
  });

  it('no crea el producto nuevo si la ficha no se revisó contra la factura', async () => {
    (
      scan.lineDecisions[1]!.newProduct as unknown as { reviewed: boolean }
    ).reviewed = false;

    await expect(
      TenantContext.run(ctx, () => service.apply(scan.id, user)),
    ).rejects.toThrow(/confirmar los datos/);
    expect(deps.products.create).not.toHaveBeenCalled();
    expect(deps.purchasing.create).not.toHaveBeenCalled();
  });

  it('pide categoría, costo, stock mínimo y precio de venta antes de crear', async () => {
    scan.lineDecisions[1]!.newProduct = {
      sku: 'ARROZ-500',
      name: 'Arroz Diana 500 g',
      unit: 'und',
      itemType: 'ingredient',
      reviewed: true,
    } as never;

    const error = await TenantContext.run(ctx, () =>
      service.apply(scan.id, user),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    const message = (error as Error).message;
    expect(message).toMatch(/la categoría/);
    expect(message).toMatch(/el costo de compra/);
    expect(message).toMatch(/el stock mínimo/);
    expect(message).toMatch(/el precio de venta/);
    expect(deps.products.create).not.toHaveBeenCalled();
  });

  it('un insumo que no se vende no necesita precio de venta', async () => {
    Object.assign(scan.lineDecisions[1]!.newProduct as object, {
      salePrice: undefined,
      notSold: true,
    });

    await TenantContext.run(ctx, () => service.apply(scan.id, user));

    expect(deps.products.create.mock.calls[0]?.[0]).toMatchObject({
      salePrice: undefined,
      cost: 2500,
      minStock: 0,
    });
  });
});
