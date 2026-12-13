import { describe, it, expect, beforeEach } from 'vitest';

import { LedgerService } from './ledger.service';
import { ACC, SEED_ACCOUNTS } from '../domain/ledger.constants';
import {
  asientosEnMemoria,
  cuentasEnMemoria,
} from '../testing/libro-en-memoria.test';

/**
 * Siembra del plan de cuentas en empresas YA creadas.
 *
 * Antes solo se sembraba si no había ninguna cuenta `system`. Una empresa que
 * nació con el plan viejo (sin 2408/2495) nunca recibía las cuentas nuevas, y
 * `post` lanzaba «Cuentas inexistentes»… que `safePost` se traga: la venta se
 * cobraba y el asiento no existía, sin que nadie se enterara. (Que la siembra
 * inserte solo lo que falta lo fija `cuenta-contable.mongo-repository.spec.ts`.)
 */
describe('LedgerService · siembra del plan en empresas existentes', () => {
  /** Plan con el que nacieron las empresas antes del cambio de PUC. */
  const PLAN_VIEJO = SEED_ACCOUNTS.filter((a) => a.code !== '2408' && a.code !== '2495').map((a) => ({
    code: a.code,
    // Nombre viejo: la siembra no debe pisarlo.
    name: a.code === '2367' ? 'IVA por pagar' : a.name,
    type: a.type,
  }));

  let cuentas: ReturnType<typeof cuentasEnMemoria>;
  let service: LedgerService;

  beforeEach(() => {
    cuentas = cuentasEnMemoria(PLAN_VIEJO);
    service = new LedgerService(cuentas as never, asientosEnMemoria() as never);
  });

  it('una venta con INC asienta en una empresa creada con el plan viejo', async () => {
    const saved = await service.post({
      date: '2026-10-13',
      sourceType: 'sale',
      lines: [
        { accountCode: ACC.CAJA, debit: 30_000 },
        { accountCode: ACC.INGRESOS_VENTAS, credit: 27_778 },
        { accountCode: ACC.INC_POR_PAGAR, credit: 2_222 },
      ],
    });

    expect(saved.totalDebit).toBe(30_000);
    expect(saved.lines.map((l) => l.accountCode)).toContain('2495');
  });

  it('pide asegurar el plan base completo antes de listar', async () => {
    await service.listAccounts();

    expect(cuentas.asegurarPlanBase).toHaveBeenCalledWith(SEED_ACCOUNTS);
    const codes = cuentas.filas.map((a) => a.code);
    expect(codes).toContain('2408');
    expect(codes).toContain('2495');
    // La 2367 conserva el nombre que ya tenía: la siembra no renombra.
    expect(cuentas.filas.find((a) => a.code === '2367')?.name).toBe('IVA por pagar');
  });

  it('empresa nueva: siembra el plan entero', async () => {
    cuentas = cuentasEnMemoria([]);
    service = new LedgerService(cuentas as never, asientosEnMemoria() as never);

    await service.listAccounts();

    expect(cuentas.filas.map((a) => a.code).sort()).toEqual(SEED_ACCOUNTS.map((a) => a.code).sort());
    expect(cuentas.filas.every((a) => a.system)).toBe(true);
  });

  it('crear una cuenta propia: la marca como no del sistema y rechaza un código repetido', async () => {
    const creada = await service.createAccount({ code: '519999', name: 'Otros', type: 'expense' } as never);
    expect(creada).toMatchObject({ code: '519999', system: false, active: true });
    await expect(
      service.createAccount({ code: '519999', name: 'Otra vez', type: 'expense' } as never),
    ).rejects.toThrow(/ya existe/);
  });
});
