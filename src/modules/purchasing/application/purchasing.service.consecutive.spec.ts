import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ordenesEnMemoria, nuevoIdDePrueba } from '../testing/ordenes-en-memoria.test';

// SWC emite `Object` como metadata de tipo para los @Prop() con uniones de
// literales, y @nestjs/mongoose lanza al no poder inferir el tipo cuando se
// importan los esquemas. Los repositorios van en memoria: neutralizamos los
// decoradores/SchemaFactory para poder importar el servicio.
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

import { PurchasingService } from './purchasing.service';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';

/**
 * Consecutivo de órdenes de compra: PurchasingService.nextNumber, formato
 * `OC-000012` (prefijo fijo + seq con padStart 6, clave `purchase_order`).
 *
 * `nextNumber` es privado; se ejercita a través de `create`, verificando el
 * `number` con que se llama a orders.crear. El contador se mockea con el
 * siguiente valor N. De paso se valida el cálculo de totales de buildLines.
 *
 * Constructor (orden): (orders, payables, contadores, stock, products, tax,
 * ledgerPosting, sedes, businesses)
 */
describe('PurchasingService.nextNumber (consecutivo OC-000012)', () => {
  const sedeId = nuevoIdDePrueba();

  const user: JwtUser = {
    userId: 'u1',
    email: 'comprador@erp.local',
    name: 'Comprador',
    role: 'buyer',
    sedeIds: [sedeId],
    permissions: [],
  } as unknown as JwtUser;

  let orders: any;
  let contadores: any;
  let tax: any;
  let service: PurchasingService;

  function wire(seq: number) {
    orders = ordenesEnMemoria();
    contadores = { siguiente: vi.fn().mockResolvedValue(seq) };
    tax = {
      // IVA 19% sobre la base del renglón.
      compute: vi
        .fn()
        .mockImplementation((_code: string, base: number) =>
          Promise.resolve({ taxAmount: Math.round(base * 0.19) }),
        ),
    };
    service = new PurchasingService(
      orders,
      {} as any, // payables
      contadores,
      {} as any, // stock
      // Ningún renglón de esta prueba viene en presentación de compra, así que
      // no hace falta resolver ningún producto.
      {} as any, // products
      tax,
      {} as any, // ledgerPosting
      {} as any, // sedes (SedesService)
      {} as any, // businesses
    );
  }

  beforeEach(() => {
    wire(12);
  });

  it('formatea OC-000012 con padStart de 6', async () => {
    await service.create(
      {
        sedeId,
        lines: [{ qty: 2, unitCost: 1_000 }],
      } as any,
      user,
    );

    expect(orders.crear).toHaveBeenCalledTimes(1);
    const [doc] = orders.crear.mock.calls[0];
    expect(doc.number).toBe('OC-000012');
  });

  it('usa la clave de contador `purchase_order`', async () => {
    await service.create(
      {
        sedeId,
        lines: [{ qty: 1, unitCost: 500 }],
      } as any,
      user,
    );

    expect(contadores.siguiente).toHaveBeenCalledWith('purchase_order');
  });

  it('buildLines: subtotal = Σ(unitCost·qty), total = subtotal + IVA de renglones', async () => {
    await service.create(
      {
        sedeId,
        lines: [
          { qty: 2, unitCost: 1_000, taxCode: 'IVA_19' }, // sub 2000, iva 380
          { qty: 3, unitCost: 500 }, // sub 1500, sin taxCode → iva 0
        ],
      } as any,
      user,
    );

    const [doc] = orders.crear.mock.calls[0];
    expect(doc.subtotal).toBe(3_500);
    expect(doc.taxAmount).toBe(380);
    expect(doc.total).toBe(3_880);
  });
});
