import { describe, it, expect, vi, beforeEach } from 'vitest';

// SWC emite `Object` como metadata para los @Prop() con uniones de literales y
// @nestjs/mongoose revienta al importar los esquemas. Mismo patrón que el resto
// de las pruebas.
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

import { BusinessMongoRepository } from './business.mongo-repository';

/**
 * Las consultas ATÓMICAS del cupo viven aquí: son el candado que impide que dos
 * peticiones simultáneas pasen ambas por el último documento. Se comprueba la
 * forma exacta del filtro y del update, porque un cambio "inocente" (leer y
 * luego escribir) rompería la garantía sin romper ningún otro test.
 */
describe('BusinessMongoRepository · operaciones atómicas de cupo', () => {
  const BIZ = '68b0f3c2a1d4e5f6a7b8c9d0';
  let model: any;
  let repo: BusinessMongoRepository;

  function build(encuentra: boolean) {
    model = {
      updateOne: vi.fn(() => ({ exec: () => Promise.resolve({}) })),
      findOneAndUpdate: vi.fn(() => ({
        exec: () => Promise.resolve(encuentra ? { _id: BIZ } : null),
      })),
      findById: vi.fn(() => ({ exec: () => Promise.resolve(null) })),
      findByIdAndUpdate: vi.fn(() => ({ exec: () => Promise.resolve(null) })),
      deleteOne: vi.fn(() => ({ exec: () => Promise.resolve({}) })),
      exists: vi.fn(async () => null),
      find: vi.fn(),
    };
    repo = new BusinessMongoRepository(model as never);
  }

  beforeEach(() => vi.clearAllMocks());

  it('el cupo mensual se reclama con un findOneAndUpdate condicionado al tope', async () => {
    build(true);

    await expect(repo.takeMonthlyDocument(BIZ, 400)).resolves.toBe(true);

    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: BIZ, docsThisMonth: { $lt: 400 } },
      { $inc: { docsThisMonth: 1 } },
    );
  });

  it('si el filtro no casa (cupo agotado) no reclama nada', async () => {
    build(false);

    await expect(repo.takeMonthlyDocument(BIZ, 400)).resolves.toBe(false);
  });

  it('un crédito comprado solo se gasta si hay saldo, y cuenta como documento del mes', async () => {
    build(true);

    await expect(repo.takeDocCredit(BIZ)).resolves.toBe(true);

    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: BIZ, docCredits: { $gt: 0 } },
      { $inc: { docCredits: -1, docsThisMonth: 1 } },
    );
  });

  it('las lecturas por foto llevan su propio contador y su propio tope', async () => {
    build(true);

    await expect(repo.takeScan(BIZ, 30)).resolves.toBe(true);

    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: BIZ, scansThisMonth: { $lt: 30 } },
      { $inc: { scansThisMonth: 1 } },
    );
  });

  it('el reinicio mensual solo actúa si el período guardado es distinto', async () => {
    build(true);

    await repo.resetDocsPeriodIfChanged(BIZ, '2026-12');
    await repo.resetScansPeriodIfChanged(BIZ, '2026-12');

    expect(model.updateOne).toHaveBeenNthCalledWith(
      1,
      { _id: BIZ, docsPeriod: { $ne: '2026-12' } },
      { $set: { docsPeriod: '2026-12', docsThisMonth: 0 } },
    );
    expect(model.updateOne).toHaveBeenNthCalledWith(
      2,
      { _id: BIZ, scansPeriod: { $ne: '2026-12' } },
      { $set: { scansPeriod: '2026-12', scansThisMonth: 0 } },
    );
  });

  it('acreditar un paquete es idempotente por pago: el filtro excluye los ya acreditados', async () => {
    build(true);

    await repo.addDocCredits(BIZ, 500, 'pay1');

    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: BIZ, docCreditPayments: { $ne: 'pay1' } },
      { $inc: { docCredits: 500 }, $addToSet: { docCreditPayments: 'pay1' } },
    );
  });

  it('devolver un documento mensual exige seguir en el mismo mes y no baja de cero', async () => {
    build(true);

    await repo.refundMonthlyDocument(BIZ, '2026-12');

    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: BIZ, docsPeriod: '2026-12', docsThisMonth: { $gt: 0 } },
      { $inc: { docsThisMonth: -1 } },
    );
  });

  it('devolver un crédito es un pipeline atómico que no baja el mes de cero', async () => {
    build(true);

    await repo.refundDocCredit(BIZ, '2026-12');

    const [filtro, pipeline] = model.updateOne.mock.calls[0];
    expect(filtro).toEqual({ _id: BIZ });
    const set = pipeline[0].$set;
    expect(set.docCredits).toEqual({ $add: ['$docCredits', 1] });
    expect(set.docsThisMonth.$cond[0]).toEqual({ $eq: ['$docsPeriod', '2026-12'] });
    expect(set.docsThisMonth.$cond[1]).toEqual({
      $max: [0, { $subtract: ['$docsThisMonth', 1] }],
    });
  });

  it('updatePlan sin campos no escribe; con campos solo toca los provistos', async () => {
    build(true);

    await repo.updatePlan(BIZ, {});
    expect(model.findByIdAndUpdate).not.toHaveBeenCalled();
    expect(model.findById).toHaveBeenCalledWith(BIZ);

    await repo.updatePlan(BIZ, { status: 'suspended' });
    expect(model.findByIdAndUpdate).toHaveBeenCalledWith(
      BIZ,
      { $set: { status: 'suspended' } },
      { new: true },
    );
  });

  it('las empresas operativas son trial y active, con la proyección mínima', async () => {
    build(true);
    const select = vi.fn(() => ({ exec: () => Promise.resolve([]) }));
    model.find.mockReturnValue({ select });

    await repo.listActive();

    expect(model.find).toHaveBeenCalledWith({
      status: { $in: ['trial', 'active'] },
    });
    expect(select).toHaveBeenCalledWith('_id dbName tipoNegocio status');
  });
});
