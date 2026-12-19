import { describe, it, expect, vi } from 'vitest';
import { Types } from 'mongoose';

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

import { ACC } from '../../core-ledger/domain/ledger.constants';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import {
  armarFinanceService,
  categoriaDePrueba,
  categoriasEnMemoria,
  gastoDePrueba,
  gastosEnMemoria,
  sedeFiscal,
  sedesParaFinanzas,
} from '../testing/finanzas-en-memoria.test';
import { TenantContext } from '../../../shared/tenancy/tenant-context';

/**
 * Editar o borrar un gasto tiene que mover el libro (checklist 1.13). Antes
 * `updateExpense` y `deleteExpense` solo tocaban tesorería: un gasto de
 * $100.000 corregido a $80.000 seguía pesando $100.000 en el balance, y uno
 * borrado seguía ahí para siempre. El asiento no se edita: se reversa y, si el
 * gasto sigue vivo, se postea otro con los datos nuevos.
 */
describe('FinanceService · editar o borrar un gasto mueve el libro', () => {
  const SEDE = new Types.ObjectId().toString();
  const CAT = new Types.ObjectId().toString();
  const NOMINA = new Types.ObjectId().toString();
  const user = {
    userId: 'u1',
    email: 'duena@bookipos.local',
    role: 'owner',
    sedeIds: [SEDE],
    permissions: [],
  } as unknown as JwtUser;

  function build() {
    const gasto = gastoDePrueba({
      sedeId: SEDE,
      categoryId: CAT,
      categoryName: 'Servicios',
      paymentMethod: 'cash',
    });
    const categorias = categoriasEnMemoria(() => [
      categoriaDePrueba({ id: CAT, name: 'Servicios', kind: 'expense' }),
      categoriaDePrueba({ id: NOMINA, name: 'Nómina', kind: 'payroll' }),
    ]);
    const expenses = gastosEnMemoria([gasto]);
    const ledgerPosting = {
      postExpense: vi.fn().mockResolvedValue(undefined),
      reverseExpense: vi.fn().mockResolvedValue(undefined),
    };
    const service = armarFinanceService({
      categories: categorias,
      expenses,
      ledgerPosting,
      treasuryPosting: { post: vi.fn(), reverse: vi.fn() },
      sedes: sedesParaFinanzas([sedeFiscal(SEDE, { responsabilidadFiscal: 'responsable_iva' })]),
    });
    const run = <T>(fn: () => Promise<T>) =>
      TenantContext.run({ businessId: 'b1', dbName: 'biz_b1', tipoNegocio: 'retail' }, fn);
    return { gasto, expenses, ledgerPosting, service, run };
  }

  it('al cambiar el monto, reversa el asiento y postea el nuevo con los datos editados', async () => {
    const { gasto, ledgerPosting, service, run } = build();

    await run(() =>
      service.updateExpense(gasto.id, { amount: 80_000, taxAmount: 15_200 } as never, user),
    );

    expect(ledgerPosting.reverseExpense).toHaveBeenCalledWith(gasto.id, user.email);
    expect(ledgerPosting.postExpense).toHaveBeenCalledOnce();
    expect(ledgerPosting.postExpense.mock.calls[0]![0]).toMatchObject({
      expenseId: gasto.id,
      sedeId: SEDE,
      amount: 80_000,
      tax: 15_200,
      ivaDescontable: 15_200,
      status: 'paid',
      paymentMethod: 'cash',
      date: '2026-10-10',
      withholding: 0,
    });
    // Primero la reversa, después el nuevo: si fuera al revés, el índice de
    // un asiento vivo por origen tomaría el nuevo por «ya posteado».
    expect(ledgerPosting.reverseExpense.mock.invocationCallOrder[0]!).toBeLessThan(
      ledgerPosting.postExpense.mock.invocationCallOrder[0]!,
    );
  });

  it('pasar de pagado a por pagar también re-postea (cambia la contrapartida)', async () => {
    const { gasto, ledgerPosting, service, run } = build();

    await run(() => service.updateExpense(gasto.id, { status: 'payable' } as never, user));

    expect(ledgerPosting.reverseExpense).toHaveBeenCalledOnce();
    expect(ledgerPosting.postExpense.mock.calls[0]![0].status).toBe('payable');
  });

  it('una edición que no toca el libro (nota, proveedor) no reversa nada', async () => {
    const { gasto, ledgerPosting, service, run } = build();

    await run(() =>
      service.updateExpense(gasto.id, { note: 'factura 123', amount: 100_000 } as never, user),
    );

    expect(ledgerPosting.reverseExpense).not.toHaveBeenCalled();
    expect(ledgerPosting.postExpense).not.toHaveBeenCalled();
  });

  it('la categoría de nómina lleva el gasto a la cuenta de personal', async () => {
    const { gasto, ledgerPosting, service, run } = build();

    await run(() =>
      service.updateExpense(gasto.id, { categoryId: NOMINA } as never, user),
    );

    expect(ledgerPosting.postExpense.mock.calls[0]![0].expenseAccount).toBe(ACC.GASTOS_PERSONAL);
  });

  it('borrar el gasto reversa su asiento', async () => {
    const { gasto, expenses, ledgerPosting, service, run } = build();

    await run(() => service.deleteExpense(gasto.id, user));

    expect(expenses.eliminar).toHaveBeenCalledWith(gasto.id);
    expect(ledgerPosting.reverseExpense).toHaveBeenCalledWith(gasto.id, user.email);
    expect(ledgerPosting.postExpense).not.toHaveBeenCalled();
  });
});
