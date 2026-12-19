import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { comandasEnMemoria, mesasEnMemoria, nuevoIdDePrueba } from '../testing/restaurante-en-memoria.test';

// SWC emite `Object` como metadata de tipo para los @Prop() con uniones de
// literales, y @nestjs/mongoose lanza al no poder inferir el tipo cuando se
// importan los esquemas. Estos tests no usan los esquemas reales (repositorios
// en memoria): neutralizamos decoradores/SchemaFactory para importar el servicio.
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

import { RestaurantService } from './restaurant.service';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';

/**
 * Puente restaurante → POS: RestaurantService.sendToCaja y reconcileFromPos.
 * Servicio instanciado DIRECTAMENTE con repositorios en memoria. Constructor
 * (orden): tables, orders, contadores, params, tax, posOrders
 *
 * getOrder() lee la comanda del repositorio, valida la sede y reconcilia.
 */
describe('RestaurantService puente restaurante → POS', () => {
  const sedeId = nuevoIdDePrueba();
  const orderObjId = nuevoIdDePrueba();
  const tableId = nuevoIdDePrueba();

  const user: JwtUser = {
    userId: 'u1',
    email: 'mesero@erp.local',
    name: 'Mesero',
    role: 'Dueño',
    sedeIds: [sedeId],
    permissions: [],
  } as unknown as JwtUser;

  function comandaDoc(overrides: Record<string, any> = {}) {
    return {
      id: orderObjId,
      number: 'CMD-000001',
      sedeId,
      tableId,
      tableName: 'Mesa 1',
      status: 'open',
      tipAmount: 0,
      incRate: 8,
      tipRate: 10,
      tipAccepted: true,
      items: [],
      ...overrides,
    };
  }

  /** Ítem de comanda como lo guarda el repositorio (con el _id de su subdocumento). */
  const item = (campos: Record<string, any>) => ({ _id: nuevoIdDePrueba(), sentToKitchen: false, ...campos });

  let tables: ReturnType<typeof mesasEnMemoria>;
  let orders: ReturnType<typeof comandasEnMemoria>;
  let posOrders: any;
  let service: RestaurantService;

  function build(doc: any) {
    orders = comandasEnMemoria([doc]);
    tables = mesasEnMemoria([{ id: tableId, sedeId, status: 'occupied' }]);
    posOrders = {
      open: vi.fn().mockResolvedValue({ _id: nuevoIdDePrueba() }),
      getOrFail: vi.fn(),
    };
    service = new RestaurantService(
      tables as never,
      orders as never,
      {} as any, // contadores
      {} as any, // params
      {} as any, // tax
      posOrders,
    );
    return doc;
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sendToCaja: ítem SIN productId (texto libre) → BadRequest mencionando el ítem y NO llama posOrders.open', async () => {
    const doc = build(
      comandaDoc({
        status: 'open',
        items: [
          item({ productId: nuevoIdDePrueba(), name: 'Bandeja', qty: 1, unitPrice: 100 }),
          item({ name: 'Nota especial libre', qty: 1, unitPrice: 0 }), // sin productId
        ],
      }),
    );

    await expect(service.sendToCaja(doc.id, user)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.sendToCaja(doc.id, user)).rejects.toThrow(
      /Nota especial libre/,
    );
    expect(posOrders.open).not.toHaveBeenCalled();
  });

  it('sendToCaja: idempotente si ya tiene posOrderId → devuelve sin llamar posOrders.open', async () => {
    const existingPos = nuevoIdDePrueba();
    // status 'open' (no 'billed') para que reconcileFromPos sea no-op.
    const doc = build(
      comandaDoc({
        status: 'open',
        posOrderId: existingPos,
        items: [
          item({ productId: nuevoIdDePrueba(), name: 'Bandeja', qty: 1, unitPrice: 100 }),
        ],
      }),
    );

    const result = await service.sendToCaja(doc.id, user);
    expect(posOrders.open).not.toHaveBeenCalled();
    expect(result.posOrderId).toBe(existingPos);
  });

  it('sendToCaja: camino feliz → abre cuenta POS con líneas {productId,qty}, estampa posOrderId + status billed y guarda', async () => {
    const p1 = nuevoIdDePrueba();
    const p2 = nuevoIdDePrueba();
    const posId = nuevoIdDePrueba();
    const doc = build(
      comandaDoc({
        status: 'open',
        items: [
          item({ productId: p1, name: 'Bandeja', qty: 2, unitPrice: 100 }),
          item({ productId: p2, name: 'Jugo', qty: 1, unitPrice: 50 }),
        ],
      }),
    );
    posOrders.open.mockResolvedValue({ _id: posId });

    const result = await service.sendToCaja(doc.id, user);

    expect(posOrders.open).toHaveBeenCalledTimes(1);
    const [posDto, calledUser, restaurantOrderId] = posOrders.open.mock.calls[0];
    expect(posDto.sedeId).toBe(sedeId);
    expect(posDto.lines).toEqual([
      { productId: p1, qty: 2 },
      { productId: p2, qty: 1 },
    ]);
    expect(calledUser).toBe(user);
    expect(restaurantOrderId).toBe(orderObjId);

    expect(result.posOrderId).toBe(posId);
    expect(result.status).toBe('billed');
    // Lo guardado: la cuenta POS, el estado y los totales de la precuenta
    // (150 de consumo con el INC incluido y la propina del 10 %).
    expect(orders.filas[0]).toMatchObject({ posOrderId: posId, status: 'billed', subtotal: 250, tipAmount: 25, total: 275 });
    // Marca la mesa como bill_requested.
    expect(tables.cambiarEstado).toHaveBeenCalledWith(tableId, 'bill_requested');
  });

  it('reconcileFromPos (vía getOrder): cuenta POS closed → comanda closed y libera la mesa', async () => {
    const posId = nuevoIdDePrueba();
    const closedAt = new Date();
    const doc = build(
      comandaDoc({ status: 'billed', posOrderId: posId }),
    );
    posOrders.getOrFail.mockResolvedValue({ status: 'closed', closedAt });

    const result = await service.getOrder(doc.id, user);

    expect(result.status).toBe('closed');
    expect(result.closedAt).toEqual(closedAt);
    // freeTable → la mesa queda libre y sin comanda.
    expect(tables.liberar).toHaveBeenCalledWith(tableId);
    expect(orders.filas[0]?.status).toBe('closed');
  });

  it('reconcileFromPos (vía getOrder): cuenta POS void → comanda vuelve a open y limpia posOrderId', async () => {
    const posId = nuevoIdDePrueba();
    const doc = build(
      comandaDoc({ status: 'billed', posOrderId: posId }),
    );
    posOrders.getOrFail.mockResolvedValue({ status: 'void' });

    const result = await service.getOrder(doc.id, user);

    expect(result.status).toBe('open');
    // Se quita la cuenta (posOrderId: null) para permitir reenviar.
    expect(orders.actualizar).toHaveBeenCalledWith(doc.id, { status: 'open', posOrderId: null });
    expect(result.posOrderId).toBeUndefined();
    expect(orders.filas[0]?.posOrderId).toBeUndefined();
  });
});
