import { describe, it, expect, vi, beforeEach } from 'vitest';

// SWC emite `Object` como metadata de tipo para los @Prop() con uniones de
// literales, y @nestjs/mongoose lanza al no poder inferir el tipo cuando se
// importan los esquemas ajenos que el servicio arrastra.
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
import { contadoresEnMemoria, cuentasEnMemoria, nuevoIdDePrueba, turnoAbiertoEnMemoria } from '../testing/repositorios-en-memoria.test';

/**
 * Consecutivo de cuentas del POS: OrdersService.nextOrderNumber, formato
 * `SEDE-C-000012` (código de sede + '-C-' + seq con padStart 6).
 *
 * `nextOrderNumber` es privado; se ejercita a través de `open`, verificando el
 * `orderNumber` con que se crea la cuenta. El contador atómico arranca en
 * `seq - 1` para que el siguiente valor sea `seq`.
 *
 * Constructor (orden): (cuentas, contadores, sesionesCaja, sedes, catalog, sales)
 */
describe('OrdersService.nextOrderNumber (consecutivo SEDE-C-000012)', () => {
  const sedeId = nuevoIdDePrueba();

  const user: JwtUser = {
    userId: 'u1',
    email: 'cajero@erp.local',
    name: 'Cajero',
    role: 'cashier',
    sedeIds: [sedeId],
    permissions: [],
  } as unknown as JwtUser;

  let cuentas: ReturnType<typeof cuentasEnMemoria>;
  let contadores: ReturnType<typeof contadoresEnMemoria>;
  let service: OrdersService;

  function wire(seq: number, sedeCode: string) {
    cuentas = cuentasEnMemoria();
    contadores = contadoresEnMemoria({ [`order:${sedeId}`]: seq - 1 });
    const sedes = {
      findOrFail: vi.fn().mockImplementation(async (id: string) => ({ id, code: sedeCode, name: 'Sede' })),
    };
    service = new OrdersService(
      cuentas,
      contadores,
      turnoAbiertoEnMemoria() as never, // assertCajaOpen: hay caja abierta
      sedes as any,
      {} as any, // catalog (sin líneas → no se usa)
      {} as any, // sales
    );
  }

  beforeEach(() => {
    wire(12, 'S1');
  });

  it('formatea SEDE-C-000012 con padStart de 6 y sede en mayúsculas', async () => {
    await service.open({ sedeId } as any, user);

    expect(cuentas.crear).toHaveBeenCalledTimes(1);
    expect(cuentas.crear.mock.calls[0]![0].orderNumber).toBe('S1-C-000012');
  });

  it('pide el siguiente a la clave del contador por sede, de uno en uno', async () => {
    await service.open({ sedeId } as any, user);

    expect(contadores.siguiente).toHaveBeenCalledTimes(1);
    expect(contadores.siguiente).toHaveBeenCalledWith(`order:${sedeId}`);
  });

  it('con seq grande no trunca ni recorta: SEDE-C-1234567', async () => {
    wire(1_234_567, 'centro');
    await service.open({ sedeId } as any, user);
    // padStart solo rellena hasta 6; números mayores se muestran completos.
    expect(cuentas.crear.mock.calls[0]![0].orderNumber).toBe('CENTRO-C-1234567');
  });
});
