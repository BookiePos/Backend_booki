import { describe, it, expect, vi, beforeEach } from 'vitest';
import { comandasEnMemoria, mesasEnMemoria, nuevoIdDePrueba } from '../testing/restaurante-en-memoria.test';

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

import { RestaurantService } from './restaurant.service';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';

/**
 * Consecutivo de comandas: RestaurantService.nextNumber, formato `CMD-000012`
 * (prefijo fijo + seq con padStart 6, clave de contador `restaurant_order`).
 *
 * `nextNumber` es privado; se ejercita a través de `openOrder`, verificando el
 * `number` con que se llama a orders.crear. El contador se mockea con el
 * siguiente valor N. resolveRates cae a los defaults del módulo cuando tax/params
 * lanzan (aquí devuelven objetos vacíos → se usan los defaults, sin romper).
 *
 * Constructor (orden): (tables, orders, contadores, params, tax, posOrders)
 */
describe('RestaurantService.nextNumber (consecutivo CMD-000012)', () => {
  const sedeId = nuevoIdDePrueba();
  const tableId = nuevoIdDePrueba();

  const user: JwtUser = {
    userId: 'u1',
    email: 'mesero@erp.local',
    name: 'Mesero',
    role: 'waiter',
    sedeIds: [sedeId],
    permissions: [],
  } as unknown as JwtUser;

  let tables: ReturnType<typeof mesasEnMemoria>;
  let orders: ReturnType<typeof comandasEnMemoria>;
  let contadores: any;
  let params: any;
  let tax: any;
  let service: RestaurantService;

  function wire(seq: number) {
    tables = mesasEnMemoria([
      { id: tableId, sedeId, name: 'Mesa 1', zone: 'Principal', active: true, status: 'free' },
    ]);
    orders = comandasEnMemoria();
    contadores = { siguiente: vi.fn().mockResolvedValue(seq) };
    // resolveRates: devolvemos objetos sin `rate`/`value` numérico → el servicio
    // conserva los defaults del módulo. No lanza, así no ensucia el log.
    tax = { resolveRate: vi.fn().mockResolvedValue({}) };
    params = { resolve: vi.fn().mockResolvedValue({}) };
    service = new RestaurantService(
      tables as never,
      orders as never,
      contadores,
      params,
      tax,
      {} as any, // posOrders
    );
  }

  beforeEach(() => {
    wire(12);
  });

  it('formatea CMD-000012 con padStart de 6', async () => {
    await service.openOrder({ tableId } as any, user);

    expect(orders.crear).toHaveBeenCalledTimes(1);
    const [doc] = orders.crear.mock.calls[0] as any[];
    expect(doc.number).toBe('CMD-000012');
  });

  it('usa la clave de contador compartida `restaurant_order`', async () => {
    await service.openOrder({ tableId } as any, user);

    expect(contadores.siguiente).toHaveBeenCalledWith('restaurant_order');
  });

  it('ocupa la mesa con la comanda recién abierta', async () => {
    const r = await service.openOrder({ tableId } as any, user);

    expect(tables.ocupar).toHaveBeenCalledWith(tableId, r.id);
    expect(tables.filas[0]).toMatchObject({ status: 'occupied', currentOrderId: r.id });
  });

  it('rellena con ceros a la izquierda para seq de un dígito: CMD-000007', async () => {
    wire(7);
    await service.openOrder({ tableId } as any, user);
    const [doc] = orders.crear.mock.calls[0] as any[];
    expect(doc.number).toBe('CMD-000007');
  });
});
