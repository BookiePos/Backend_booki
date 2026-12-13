import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';

vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: { createForClass: () => ({ index: () => undefined, pre: () => undefined }) },
  };
});

import { CuentaContableMongoRepository } from './cuenta-contable.mongo-repository';

const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });
const plan = [
  { code: '1105', name: 'Caja', type: 'asset' as const },
  { code: '2408', name: 'IVA por pagar', type: 'liability' as const },
  { code: '2495', name: 'INC por pagar', type: 'liability' as const },
];

function armar(existentes: string[]) {
  const accounts: any = {
    find: vi.fn(() => ({ select: () => exec(existentes.map((code) => ({ code }))), sort: () => exec([]), ...exec([]) })),
    bulkWrite: vi.fn(() => Promise.resolve({})),
    exists: vi.fn(() => exec(null)),
    create: vi.fn((d: any) => Promise.resolve({ toObject: () => ({ _id: new Types.ObjectId(), ...d }) })),
  };
  return { accounts, repo: new CuentaContableMongoRepository(accounts) };
}

describe('CuentaContableMongoRepository', () => {
  it('siembra solo lo que falta, por upsert con $setOnInsert (nunca pisa una cuenta existente)', async () => {
    const { repo, accounts } = armar(['1105']);

    await repo.asegurarPlanBase(plan);

    const [ops, opciones] = accounts.bulkWrite.mock.calls[0];
    expect(ops.map((o: any) => o.updateOne.filter.code).sort()).toEqual(['2408', '2495']);
    for (const op of ops) {
      expect(op.updateOne.upsert).toBe(true);
      expect(Object.keys(op.updateOne.update)).toEqual(['$setOnInsert']);
      expect(op.updateOne.update.$setOnInsert).toMatchObject({ system: true, active: true });
    }
    expect(opciones).toEqual({ ordered: false });
  });

  it('con el plan completo no escribe nada', async () => {
    const { repo, accounts } = armar(['1105', '2408', '2495']);
    await repo.asegurarPlanBase(plan);
    expect(accounts.bulkWrite).not.toHaveBeenCalled();
  });

  it('existe y crear devuelven tipos planos con id como texto', async () => {
    const { repo, accounts } = armar([]);
    expect(await repo.existe('9999')).toBe(false);
    expect(accounts.exists).toHaveBeenCalledWith({ code: '9999' });
    const c = await repo.crear({ code: '519999', name: 'Otros', type: 'expense', system: false, active: true });
    expect(typeof c.id).toBe('string');
    expect(c._id).toBe(c.id);
    expect(c.system).toBe(false);
  });
});
