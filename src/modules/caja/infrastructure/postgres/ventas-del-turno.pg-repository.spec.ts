import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { CuentaPgRepository } from '../../../sales/infrastructure/postgres/cuenta.pg-repository';
import { VentaPgRepository } from '../../../sales/infrastructure/postgres/venta.pg-repository';
import { VentasDelTurnoPgRepository } from './ventas-del-turno.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SEDE = 'cccccccccccccccccccccccc';
const SESION = 'dddddddddddddddddddddddd';
const SESION2 = 'eeeeeeeeeeeeeeeeeeeeeeee';

let n = 0;
const venta = (o: Record<string, unknown> = {}) =>
  ({
    saleNumber: `FV-${++n}`,
    sedeId: SEDE,
    cashierId: 'u1',
    cashierEmail: 'a@b.co',
    lines: [],
    components: [],
    subtotal: 5000,
    total: 5000,
    payment: { method: 'cash', received: 5000, change: 0 },
    cajaSessionId: SESION,
    ...o,
  }) as never;

describe('VentasDelTurnoPgRepository', () => {
  let base: BasePrueba;
  let repo: VentasDelTurnoPgRepository;
  let ventas: VentaPgRepository;
  let cuentas: CuentaPgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new VentasDelTurnoPgRepository(base.servicio);
    ventas = new VentaPgRepository(base.servicio);
    cuentas = new CuentaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('completadas: solo las completadas del turno, con sus pagos', async () => {
    await en(A, () => ventas.crear(venta({ payments: [{ method: 'cash', amount: 2000 }, { method: 'card', amount: 3000 }] })));
    await en(A, () => ventas.crear(venta({ status: 'void' })));
    await en(A, () => ventas.crear(venta({ cajaSessionId: SESION2 })));
    const r = await en(A, () => repo.completadas(SESION));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ total: 5000, payment: { method: 'cash' }, payments: [{ method: 'cash', amount: 2000 }, { method: 'card', amount: 3000 }] });
  });

  it('contarCuentasAbiertas cuenta las abiertas de la sede', async () => {
    const c = (o: Record<string, unknown>) => ({ orderNumber: 'C-1', sedeId: SEDE, status: 'open', openedById: 'u', openedByEmail: 'e', ...o }) as never;
    await en(A, () => cuentas.crear(c({})));
    await en(A, () => cuentas.crear(c({ orderNumber: 'C-2' })));
    await en(A, () => cuentas.crear(c({ orderNumber: 'C-3', status: 'closed' })));
    expect(await en(A, () => repo.contarCuentasAbiertas(SEDE))).toBe(2);
    expect(await en(A, () => repo.contarCuentasAbiertas('ffffffffffffffffffffffff'))).toBe(0);
  });

  it('aislamiento: B no ve las ventas ni cuentas del turno de A', async () => {
    await en(A, () => ventas.crear(venta()));
    await en(A, () => cuentas.crear({ orderNumber: 'C-1', sedeId: SEDE, status: 'open', openedById: 'u', openedByEmail: 'e' } as never));
    expect(await en(B, () => repo.completadas(SESION))).toEqual([]);
    expect(await en(B, () => repo.contarCuentasAbiertas(SEDE))).toBe(0);
  });
});
