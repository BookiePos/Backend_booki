import { describe, it, expect, vi } from 'vitest';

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

import { Types } from 'mongoose';
import { TreasuryPostingService } from './treasury-posting.service';
import {
  cuentasTesoreriaEnMemoria,
  movimientosTesoreriaEnMemoria,
} from '../testing/finanzas-en-memoria.test';
import type { CuentaTesoreriaData } from '../domain/finanzas';

/**
 * Ítem 6.4: cada negocio mapea Nequi, Daviplata, QR o datáfono a su cuenta de
 * tesorería; sin mapeo cae a la cuenta del medio de siempre.
 */
describe('TreasuryPostingService · canales', () => {
  const sede = new Types.ObjectId().toString();
  const cuenta = (autoMethods: string[]) => {
    const id = new Types.ObjectId().toString();
    return { id, _id: id, sedeId: null, name: 'Cuenta', active: true, autoMethods } as unknown as CuentaTesoreriaData;
  };
  const nequi = cuenta(['nequi']);
  const banco = cuenta(['transfer', 'card']);

  function build(accounts: CuentaTesoreriaData[]) {
    const movements = movimientosTesoreriaEnMemoria();
    return {
      service: new TreasuryPostingService(cuentasTesoreriaEnMemoria(accounts) as never, movements as never),
      created: movements.filas,
      movements,
    };
  }

  const post = (channel?: string) => ({
    sourceType: 'sale' as const,
    sourceId: 's1',
    sedeId: sede,
    method: 'transfer' as const,
    channel,
    direction: 'in' as const,
    amount: 10_000,
    date: '2026-10-22',
    concept: 'Venta',
  });

  it('con cuenta mapeada al canal, el cobro por Nequi entra a ella', async () => {
    const { service, created } = build([nequi, banco]);
    await service.post(post('nequi'));
    expect(created[0]!.accountId).toBe(nequi.id);
  });

  it('sin cuenta para el canal cae a la cuenta de transferencias', async () => {
    const { service, created } = build([nequi, banco]);
    await service.post(post('daviplata'));
    expect(created[0]!.accountId).toBe(banco.id);
  });

  it('sin canal se comporta como siempre', async () => {
    const { service, created } = build([nequi, banco]);
    await service.post(post());
    expect(created[0]!.accountId).toBe(banco.id);
  });

  it('el auto-posteo es idempotente: repetir el origen no duplica el movimiento', async () => {
    const { service, created } = build([banco]);
    await service.post(post());
    await service.post(post());
    expect(created).toHaveLength(1);
  });

  it('al anular una venta quita también los movimientos por canal (<id>:<canal>)', async () => {
    const { service, movements } = build([]);
    await service.reverse('sale', ['abc', 'abc:card']);
    expect(movements.eliminarAutomaticos).toHaveBeenCalledWith('sale', ['abc', 'abc:card'], {
      conDerivados: true,
    });
  });

  it('otros orígenes no se tocan por prefijo', async () => {
    const { service, movements } = build([]);
    await service.reverse('expense', 'e1');
    expect(movements.eliminarAutomaticos).toHaveBeenCalledWith('expense', ['e1'], {
      conDerivados: false,
    });
  });
});
