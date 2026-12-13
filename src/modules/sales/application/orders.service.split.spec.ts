import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';

// SWC emite `Object` como metadata para los @Prop() con uniones de literales y
// @nestjs/mongoose revienta al importar los esquemas. Mismo patrón que el resto
// de las pruebas de ventas.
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

import { OrdersService } from './orders.service';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import { cuentaDePrueba, cuentasEnMemoria, nuevoIdDePrueba } from '../testing/repositorios-en-memoria.test';
import type { CuentaData } from '../domain/cuenta';

/**
 * Cobrar una cuenta dividida entre varios.
 *
 * El cálculo vive en el dominio y tiene sus pruebas; lo que se protege aquí es
 * lo que pasa contra la base, que es donde se pierde plata de verdad:
 *
 * - Que un cobro parcial DEJE la comanda abierta. Si la cerrara, lo que falta
 *   se queda sin cobrar y sale del inventario sin que nadie lo pague.
 * - Que dos meseros cobrando partes distintas de la misma mesa al mismo tiempo
 *   no puedan cobrar los dos lo mismo. Sin el bloqueo, ambos leen las mismas
 *   cantidades pendientes y la comanda nunca cierra.
 *
 * El constructor es:
 *   (cuentas, contadores, sesionesCaja, sedes, catalog, sales)
 */
describe('OrdersService.checkout · cuenta dividida', () => {
  const sedeId = nuevoIdDePrueba();
  const orderId = nuevoIdDePrueba();
  const PIZZA = nuevoIdDePrueba();
  const CERVEZA = nuevoIdDePrueba();

  const user: JwtUser = {
    userId: 'u1',
    email: 'mesero@bookipos.local',
    name: 'Mesero',
    sedeIds: [sedeId],
    permissions: [],
  } as unknown as JwtUser;

  /** Mesa con una pizza y cuatro cervezas, nada pagado todavía. */
  function comanda(overrides: Record<string, unknown> = {}): CuentaData {
    return cuentaDePrueba({
      id: orderId,
      _id: orderId,
      paymentSeq: 0,
      sedeId,
      lines: [
        { productId: PIZZA, qty: 1, paidQty: 0 },
        { productId: CERVEZA, qty: 4, paidQty: 0 },
      ] as never,
      ...(overrides as Partial<CuentaData>),
    });
  }

  let cuentas: ReturnType<typeof cuentasEnMemoria>;
  let sales: any;
  let service: OrdersService;

  function build(doc: CuentaData = comanda(), claimOk = true) {
    cuentas = cuentasEnMemoria([doc]);
    if (!claimOk) cuentas.tomarCobro.mockResolvedValueOnce(null);
    sales = { create: vi.fn().mockResolvedValue({ id: nuevoIdDePrueba(), _id: nuevoIdDePrueba() }) };
    service = new OrdersService(
      cuentas,
      {} as never,
      {} as never,
      { findOrFail: vi.fn(async (id: string) => ({ id, code: 'S1', name: 'Sede 1' })) } as never,
      {} as never,
      sales,
    );
  }

  /** Lo que el servicio pidió escribir al "tomar" el cobro. */
  function claim() {
    const [id, seq, pagado, cierreEn] = cuentas.tomarCobro.mock.calls[0]!;
    return { id, seq, pagado, cierreEn };
  }

  const pago = { method: 'cash' as const };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('cobrar una parte DEJA la comanda abierta', async () => {
    // Si la cerrara, las tres cervezas que faltan saldrían del inventario sin
    // que nadie las pague.
    build();

    await service.checkout(
      orderId,
      {
        payment: pago,
        lines: [
          { productId: PIZZA, qty: 1 },
          { productId: CERVEZA, qty: 1 },
        ],
      } as never,
      user,
    );

    const { pagado, cierreEn } = claim();
    expect(cierreEn).toBeUndefined();
    expect(cuentas.filas[0]!.status).toBe('open');
    expect(pagado).toEqual([1, 1]);
    // Solo se factura lo que se cobró, no la mesa entera.
    expect(sales.create.mock.calls[0][0].lines).toEqual([
      { productId: PIZZA, qty: 1 },
      { productId: CERVEZA, qty: 1 },
    ]);
  });

  it('el cobro que salda la cuenta sí la cierra', async () => {
    build(
      comanda({
        lines: [
          { productId: PIZZA, qty: 1, paidQty: 1 },
          { productId: CERVEZA, qty: 4, paidQty: 3 },
        ],
      }),
    );

    await service.checkout(
      orderId,
      { payment: pago, lines: [{ productId: CERVEZA, qty: 1 }] } as never,
      user,
    );

    const { cierreEn } = claim();
    expect(cuentas.filas[0]!.status).toBe('closed');
    expect(cierreEn).toBeInstanceOf(Date);
    expect(cuentas.filas[0]!.closedAt).toBeInstanceOf(Date);
  });

  it('sin líneas se cobra todo lo que falte, y eso cierra la cuenta', async () => {
    // Es el cobro de siempre y también el último de una cuenta dividida: por
    // eso lo que no se pudo repartir exacto lo absorbe quien paga de último.
    build(
      comanda({
        lines: [
          { productId: PIZZA, qty: 1, paidQty: 1 },
          { productId: CERVEZA, qty: 4, paidQty: 1.5 },
        ],
      }),
    );

    await service.checkout(
      orderId,
      { payment: pago } as never,
      user,
    );

    expect(sales.create.mock.calls[0][0].lines).toEqual([
      { productId: CERVEZA, qty: 2.5 },
    ]);
    expect(cuentas.filas[0]!.status).toBe('closed');
  });

  it('le pasa a la venta lo ya cobrado de cada producto (cuenta dividida en pesos exactos, 1.11)', async () => {
    // Sin esto cada parte se redondeaba por su cuenta y tres tercios de una
    // pizza de $10.001 sumaban $10.000.
    build(
      comanda({
        lines: [
          { productId: PIZZA, qty: 1, paidQty: 0.666 },
          { productId: CERVEZA, qty: 4, paidQty: 1.5 },
        ],
      }),
    );

    await service.checkout(orderId, { payment: pago } as never, user);

    const opts = sales.create.mock.calls[0][3];
    expect(opts.paidBefore.get(PIZZA)).toBe(0.666);
    expect(opts.paidBefore.get(CERVEZA)).toBe(1.5);
  });

  it('el cobro exige que nadie haya cobrado mientras tanto', async () => {
    // Dos meseros cobrando partes distintas al tiempo leerían las mismas
    // cantidades pendientes. El segundo tiene que perder.
    build(comanda({ paymentSeq: 7 }));

    await service.checkout(
      orderId,
      { payment: pago, lines: [{ productId: PIZZA, qty: 1 }] } as never,
      user,
    );

    // La toma exige la secuencia leída (7) y la sube a 8: quien llegue con la 7 pierde.
    const { id, seq } = claim();
    expect(id).toBe(orderId);
    expect(seq).toBe(7);
    expect(cuentas.filas[0]!.paymentSeq).toBe(8);
  });

  it('si otro cobró primero, este falla con 409 y NO crea la venta', async () => {
    build(comanda(), false);

    await expect(
      service.checkout(
        orderId,
        { payment: pago, lines: [{ productId: PIZZA, qty: 1 }] } as never,
        user,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(sales.create).not.toHaveBeenCalled();
    expect(cuentas.enlazarVenta).not.toHaveBeenCalled();
  });

  it('cobrar de más una línea es 400, antes de tocar nada', async () => {
    build();

    await expect(
      service.checkout(
        orderId,
        { payment: pago, lines: [{ productId: CERVEZA, qty: 6 }] } as never,
        user,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(cuentas.tomarCobro).not.toHaveBeenCalled();
    expect(sales.create).not.toHaveBeenCalled();
  });

  it('si la venta falla, lo tomado se devuelve y la cuenta vuelve a abrir', async () => {
    build(
      comanda({
        lines: [
          { productId: PIZZA, qty: 1, paidQty: 0 },
          { productId: CERVEZA, qty: 4, paidQty: 2 },
        ],
      }),
    );
    const boom = new Error('sin inventario');
    sales.create.mockRejectedValue(boom);

    await expect(
      service.checkout(
        orderId,
        { payment: pago, lines: [{ productId: PIZZA, qty: 1 }] } as never,
        user,
      ),
    ).rejects.toBe(boom);

    // Vuelve a como estaba: la pizza sin pagar y las dos cervezas que ya
    // estaban pagadas, intactas.
    expect(cuentas.devolverCobro).toHaveBeenCalledWith(orderId, [0, 2]);
    expect(cuentas.filas[0]!.lines.map((l) => l.paidQty)).toEqual([0, 2]);
    expect(cuentas.filas[0]!.status).toBe('open');
  });

  it('acumula todas las ventas de la cuenta, no solo la última', async () => {
    build();
    const saleId = nuevoIdDePrueba();
    sales.create.mockResolvedValue({ id: saleId, _id: saleId });

    await service.checkout(
      orderId,
      { payment: pago, lines: [{ productId: PIZZA, qty: 1 }] } as never,
      user,
    );

    expect(cuentas.enlazarVenta).toHaveBeenCalledWith(orderId, saleId);
    expect(cuentas.filas[0]).toMatchObject({ saleId, saleIds: [saleId] });
  });
});
