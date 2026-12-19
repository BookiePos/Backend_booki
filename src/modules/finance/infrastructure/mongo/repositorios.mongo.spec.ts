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

import { RegistroDuplicadoError } from '../../domain/finanzas';
import { CuentaPagarMongoRepository } from './cuenta-pagar.mongo-repository';
import { CuentaCobrarMongoRepository } from './cuenta-cobrar.mongo-repository';
import { MovimientoTesoreriaMongoRepository } from './movimiento-tesoreria.mongo-repository';
import { GastoMongoRepository } from './gasto.mongo-repository';
import { ConciliacionPagoMongoRepository } from './conciliacion-pago.mongo-repository';
import { CuentaTesoreriaMongoRepository } from './cuenta-tesoreria.mongo-repository';
import { PresupuestoMongoRepository } from './presupuesto.mongo-repository';

const id = () => new Types.ObjectId();
const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });
/** Cadena de consulta de Mongoose que termina en `valor`, sea cual sea el orden de los métodos. */
const consulta = <T>(valor: T) => {
  const c: any = { exec: () => Promise.resolve(valor) };
  for (const m of ['select', 'sort', 'lean', 'skip', 'limit']) c[m] = () => c;
  return c;
};
/** Un documento de Mongoose mínimo: sabe volverse objeto plano. */
const doc = <T extends object>(campos: T) => ({
  ...campos,
  toObject: () => ({ ...campos }),
  save: vi.fn(async () => undefined),
});
const duplicado = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });

describe('CuentaPagarMongoRepository / CuentaCobrarMongoRepository · abonar', () => {
  const abono = { date: '2026-10-01', amount: 200_000, method: 'cash' as const, userEmail: 'a@b.co' };

  for (const [nombre, Repo] of [
    ['cuentas por pagar', CuentaPagarMongoRepository],
    ['cuentas por cobrar', CuentaCobrarMongoRepository],
  ] as const) {
    it(`${nombre}: el abono es un update atómico condicionado a lo leído, con $inc del saldo`, async () => {
      const cuentaId = id();
      const guardada = doc({ _id: cuentaId, sedeId: id(), amount: 500_000, paidAmount: 200_000, payments: [abono] });
      const model: any = { findOneAndUpdate: vi.fn(() => exec(guardada)) };
      const repo = new (Repo as any)(model);

      const r = await repo.abonar(cuentaId.toString(), { paidAmountLeido: 0, abono, estado: 'partial' });

      const [filtro, update, opciones] = model.findOneAndUpdate.mock.calls[0];
      expect(filtro).toEqual({ _id: cuentaId, status: { $ne: 'void' }, paidAmount: 0 });
      expect(update).toEqual({
        $push: { payments: abono },
        $inc: { paidAmount: 200_000 },
        $set: { status: 'partial' },
      });
      expect(opciones).toEqual({ new: true });
      expect(r.id).toBe(cuentaId.toString());
      expect(r._id).toBe(r.id);
      expect(typeof r.sedeId).toBe('string');
    });

    it(`${nombre}: si la condición no casa (anulada o abono concurrente) devuelve null`, async () => {
      const model: any = { findOneAndUpdate: vi.fn(() => exec(null)) };
      const repo = new (Repo as any)(model);
      expect(await repo.abonar(id().toString(), { paidAmountLeido: 0, abono, estado: 'partial' })).toBeNull();
    });

    it(`${nombre}: un id inválido no consulta y devuelve null`, async () => {
      const model: any = { findOneAndUpdate: vi.fn(), findById: vi.fn() };
      const repo = new (Repo as any)(model);
      expect(await repo.abonar('no-es-id', { paidAmountLeido: 0, abono, estado: 'partial' })).toBeNull();
      expect(await repo.buscarPorId('no-es-id')).toBeNull();
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it(`${nombre}: las vivas son las abiertas o parciales, de esas sedes`, async () => {
      const sede = id();
      const model: any = { find: vi.fn(() => consulta([doc({ _id: id(), amount: 10, paidAmount: 0, dueDate: '2026-10-10' })])) };
      const repo = new (Repo as any)(model);
      const vivas = await repo.listarVivas([sede.toString()]);
      expect(model.find).toHaveBeenCalledWith({ status: { $in: ['open', 'partial'] }, sedeId: { $in: [sede] } });
      expect(vivas[0].dueDate).toBe('2026-10-10');
      await repo.listarVivas(null);
      expect(model.find).toHaveBeenLastCalledWith({ status: { $in: ['open', 'partial'] } });
    });
  }
});

describe('MovimientoTesoreriaMongoRepository', () => {
  const armar = () => {
    const model: any = {
      create: vi.fn(),
      find: vi.fn(() => consulta([])),
      updateMany: vi.fn(() => exec({})),
      deleteMany: vi.fn(() => exec({})),
    };
    return { model, repo: new MovimientoTesoreriaMongoRepository(model) };
  };

  it('el duplicado del índice único parcial sale como RegistroDuplicadoError (auto-posteo idempotente)', async () => {
    const { model, repo } = armar();
    model.create.mockRejectedValue(duplicado);
    await expect(
      repo.crear({
        accountId: id().toString(),
        date: '2026-10-01',
        direction: 'in',
        amount: 1,
        concept: 'x',
        createdByEmail: 's',
        auto: true,
        sourceType: 'sale',
        sourceId: 'v1',
      }),
    ).rejects.toBeInstanceOf(RegistroDuplicadoError);
  });

  it('cualquier otro error de escritura se propaga tal cual', async () => {
    const { model, repo } = armar();
    model.create.mockRejectedValue(new Error('timeout'));
    await expect(
      repo.crear({ accountId: id().toString(), date: 'd', direction: 'in', amount: 1, concept: 'x', createdByEmail: 's' }),
    ).rejects.toThrow('timeout');
  });

  it('crear convierte las referencias a ObjectId y entrega ids como texto', async () => {
    const { model, repo } = armar();
    const cuenta = id();
    model.create.mockImplementation(async (d: any) => doc({ _id: id(), ...d }));
    const m = await repo.crear({
      accountId: cuenta.toString(),
      sedeId: null,
      date: '2026-10-01',
      direction: 'out',
      amount: 5,
      concept: 'x',
      createdByEmail: 's',
    });
    expect(model.create.mock.calls[0][0].accountId).toEqual(cuenta);
    expect(m.accountId).toBe(cuenta.toString());
  });

  it('fijarConciliados deja conciliados los ids y sin conciliar el resto (dos updateMany)', async () => {
    const { model, repo } = armar();
    const cuenta = id();
    const a = id();
    await repo.fijarConciliados(cuenta.toString(), [a.toString()]);
    expect(model.updateMany.mock.calls[0]).toEqual([
      { accountId: cuenta, _id: { $in: [a] } },
      { $set: { reconciled: true } },
    ]);
    expect(model.updateMany.mock.calls[1]).toEqual([
      { accountId: cuenta, _id: { $nin: [a] } },
      { $set: { reconciled: false } },
    ]);
  });

  it('al anular una venta quita también los movimientos por canal (<id>:<canal>), y solo los automáticos', async () => {
    const { model, repo } = armar();
    await repo.eliminarAutomaticos('sale', ['abc', 'abc:card'], { conDerivados: true });
    const filtro = model.deleteMany.mock.calls[0][0];
    expect(filtro.sourceType).toBe('sale');
    expect(filtro.auto).toBe(true);
    expect(filtro.$or[0].sourceId.$in).toEqual(['abc', 'abc:card']);
    const regex = new RegExp(filtro.$or[1].sourceId.$regex);
    expect(regex.test('abc:nequi')).toBe(true);
    expect(regex.test('abcd:nequi')).toBe(false);
  });

  it('otros orígenes no se tocan por prefijo', async () => {
    const { model, repo } = armar();
    await repo.eliminarAutomaticos('expense', ['e1'], { conDerivados: false });
    expect(model.deleteMany.mock.calls[0][0]).toEqual({
      sourceType: 'expense',
      sourceId: { $in: ['e1'] },
      auto: true,
    });
  });

  it('el resumen de la cuenta solo trae sentido, monto y conciliación', async () => {
    const { model, repo } = armar();
    const cuenta = id();
    model.find.mockReturnValue(consulta([doc({ _id: id(), direction: 'in', amount: 7, reconciled: false })]));
    expect(await repo.resumenDeCuenta(cuenta.toString())).toEqual([{ direction: 'in', amount: 7, reconciled: false }]);
    expect(model.find).toHaveBeenCalledWith({ accountId: cuenta });
  });
});

describe('GastoMongoRepository', () => {
  const armar = () => {
    const model: any = {
      create: vi.fn(),
      find: vi.fn(() => consulta([])),
      findById: vi.fn(),
      deleteOne: vi.fn(() => exec({})),
    };
    return { model, repo: new GastoMongoRepository(model) };
  };

  it('el índice único (plantilla, ocurrencia) sale como RegistroDuplicadoError', async () => {
    const { model, repo } = armar();
    model.create.mockRejectedValue(duplicado);
    await expect(
      repo.crear({
        sedeId: id().toString(),
        categoryId: id().toString(),
        categoryName: 'c',
        concept: 'x',
        amount: 1,
        date: '2026-10-01',
        createdByEmail: 'a',
        recurringTemplateId: id().toString(),
        recurringPeriod: '2026-10-01',
      }),
    ).rejects.toBeInstanceOf(RegistroDuplicadoError);
  });

  it('crear escribe las referencias como ObjectId y devuelve ids como texto', async () => {
    const { model, repo } = armar();
    const [sede, cat, prov, plantilla] = [id(), id(), id(), id()];
    model.create.mockImplementation(async (d: any) => doc({ _id: id(), ...d }));
    const g = await repo.crear({
      sedeId: sede.toString(),
      categoryId: cat.toString(),
      categoryName: 'c',
      concept: 'x',
      amount: 1,
      date: '2026-10-01',
      createdByEmail: 'a',
      supplierId: prov.toString(),
      recurringTemplateId: plantilla.toString(),
      recurringPeriod: '2026-10-01',
    });
    const escrito = model.create.mock.calls[0][0];
    expect(escrito.sedeId).toEqual(sede);
    expect(escrito.categoryId).toEqual(cat);
    expect(escrito.supplierId).toEqual(prov);
    expect(escrito.recurringTemplateId).toEqual(plantilla);
    expect([g.sedeId, g.categoryId, g.supplierId, g.recurringTemplateId]).toEqual([
      sede.toString(),
      cat.toString(),
      prov.toString(),
      plantilla.toString(),
    ]);
  });

  it('listar filtra por sedes, fechas inclusivas y estado, el más reciente primero', async () => {
    const { model, repo } = armar();
    const sede = id();
    const c = consulta([]);
    const sort = vi.fn(() => c);
    model.find.mockReturnValue({ sort });
    await repo.listar({ sedeIds: [sede.toString()], desde: '2026-10-01', hasta: '2026-10-31', estado: 'paid' });
    expect(model.find).toHaveBeenCalledWith({
      sedeId: { $in: [sede] },
      date: { $gte: '2026-10-01', $lte: '2026-10-31' },
      status: 'paid',
    });
    expect(sort).toHaveBeenCalledWith({ date: -1, createdAt: -1 });
  });

  it('listar sin sedes (null) no filtra por sede; con lista vacía no trae nada', async () => {
    const { model, repo } = armar();
    model.find.mockReturnValue({ sort: () => consulta([]) });
    await repo.listar({ sedeIds: null });
    expect(model.find).toHaveBeenLastCalledWith({});
    await repo.listar({ sedeIds: [] });
    expect(model.find).toHaveBeenLastCalledWith({ sedeId: { $in: [] } });
  });

  it('listarParaResultados filtra por categoría y trae solo lo que se necesita para costear', async () => {
    const { model, repo } = armar();
    const cat = id();
    const select = vi.fn(() => consulta([]));
    model.find.mockReturnValue({ select });
    await repo.listarParaResultados({ desde: '2026-10-01', hasta: '2026-10-31', sedeIds: null, categoriaId: cat.toString() });
    expect(model.find).toHaveBeenCalledWith({ date: { $gte: '2026-10-01', $lte: '2026-10-31' }, categoryId: cat });
    expect(select).toHaveBeenCalledWith('categoryId categoryName date amount taxAmount sedeId');
  });

  it('actualizar con supplierId null lo quita del gasto; los demás cambios se asignan', async () => {
    const { model, repo } = armar();
    const gastoId = id();
    const guardado = doc({ _id: gastoId, sedeId: id(), categoryId: id(), supplierId: id(), amount: 1 });
    model.findById.mockReturnValue(exec(guardado));
    await repo.actualizar(gastoId.toString(), { supplierId: null, amount: 80_000, note: undefined });
    expect((guardado as any).supplierId).toBeUndefined();
    expect((guardado as any).amount).toBe(80_000);
    expect(guardado.save).toHaveBeenCalledOnce();
  });

  it('un id inválido no consulta', async () => {
    const { model, repo } = armar();
    expect(await repo.buscarPorId('x')).toBeNull();
    expect(await repo.actualizar('x', { amount: 1 })).toBeNull();
    expect(model.findById).not.toHaveBeenCalled();
  });
});

describe('ConciliacionPagoMongoRepository', () => {
  it('el índice único (sede, día, canal) sale como RegistroDuplicadoError', async () => {
    const model: any = { create: vi.fn().mockRejectedValue(duplicado) };
    const repo = new ConciliacionPagoMongoRepository(model);
    await expect(
      repo.crear({ sedeId: id().toString() } as never),
    ).rejects.toBeInstanceOf(RegistroDuplicadoError);
  });

  it('listarClaves trae solo fecha y canal de lo conciliado en el rango', async () => {
    const sede = id();
    const model: any = { find: vi.fn(() => consulta([{ date: '2026-10-20', key: 'nequi', extra: 1 }])) };
    const repo = new ConciliacionPagoMongoRepository(model);
    expect(await repo.listarClaves(sede.toString(), '2026-10-01', '2026-10-31')).toEqual([
      { date: '2026-10-20', key: 'nequi' },
    ]);
    expect(model.find).toHaveBeenCalledWith({ sedeId: sede, date: { $gte: '2026-10-01', $lte: '2026-10-31' } });
  });
});

describe('CuentaTesoreriaMongoRepository', () => {
  const armar = () => {
    const model: any = { find: vi.fn(() => consulta([])), create: vi.fn() };
    return { model, repo: new CuentaTesoreriaMongoRepository(model) };
  };

  it('con alcance de sedes trae las suyas y las consolidadas (sin sede)', async () => {
    const { model, repo } = armar();
    const sede = id();
    await repo.listar([sede.toString()]);
    expect(model.find).toHaveBeenCalledWith({ $or: [{ sedeId: { $in: [sede] } }, { sedeId: null }] });
  });

  it('sin alcance (dueño) trae todas', async () => {
    const { model, repo } = armar();
    await repo.listar(null);
    expect(model.find).toHaveBeenCalledWith({});
  });

  it('las activas por llave se piden por medio o canal', async () => {
    const { model, repo } = armar();
    await repo.listarActivasPorLlave('nequi');
    expect(model.find).toHaveBeenCalledWith({ active: true, autoMethods: 'nequi' });
  });

  it('crear sin sede escribe null', async () => {
    const { model, repo } = armar();
    model.create.mockImplementation(async (d: any) => doc({ _id: id(), ...d }));
    await repo.crear({ sedeId: null, name: 'Bancolombia', type: 'bank', openingBalance: 0, active: true, autoMethods: [] });
    expect(model.create.mock.calls[0][0].sedeId).toBeNull();
  });
});

describe('PresupuestoMongoRepository', () => {
  it('las líneas se guardan con la categoría como ObjectId y salen como texto', async () => {
    const cat = id();
    const model: any = {
      create: vi.fn(async (d: any) => doc({ _id: id(), ...d })),
    };
    const repo = new PresupuestoMongoRepository(model);
    const p = await repo.crear({
      name: '2026',
      fiscalYear: 2026,
      sedeId: null,
      scenario: 'base',
      status: 'draft',
      lines: [{ categoryId: cat.toString(), categoryName: 'Arriendo', kind: 'expense', monthly: Array(12).fill(1) }],
      createdByEmail: 'a',
    });
    expect(model.create.mock.calls[0][0].lines[0].categoryId).toEqual(cat);
    expect(p.lines[0]!.categoryId).toBe(cat.toString());
  });

  it('listar con alcance trae los de sus sedes y los consolidados, del año más reciente', async () => {
    const sede = id();
    const sort = vi.fn(() => consulta([]));
    const model: any = { find: vi.fn(() => ({ sort })) };
    const repo = new PresupuestoMongoRepository(model);
    await repo.listar({ sedeIds: [sede.toString()], fiscalYear: 2026 });
    expect(model.find).toHaveBeenCalledWith({
      fiscalYear: 2026,
      $or: [{ sedeId: { $in: [sede] } }, { sedeId: null }],
    });
    expect(sort).toHaveBeenCalledWith({ fiscalYear: -1, name: 1 });
  });
});

const esOid = (v: unknown, esperado: Types.ObjectId) => v instanceof Types.ObjectId && v.equals(esperado);

describe('CuentaCobrarMongoRepository · fiado de la venta y descuentos a la cartera', () => {
  const crea = (model: any) => new CuentaCobrarMongoRepository(model);

  it('las búsquedas por venta y por cliente filtran con ObjectId (el esquema deja Mixed saleId y customerId)', async () => {
    const venta = id();
    const cliente = id();
    const findOne = vi.fn(() => exec(null));
    const chain = { sort: vi.fn(() => ({ exec: () => Promise.resolve([]) })), exec: () => Promise.resolve([]) };
    const find = vi.fn(() => chain);
    const repo = crea({ findOne, find });
    await repo.buscarDeVenta(String(venta));
    await repo.buscarNoAnuladaDeVenta(String(venta));
    await repo.listarAbiertasDeCliente(String(cliente));
    await repo.listarConAjuste('sin_referencia:x', String(cliente));

    expect(esOid((findOne.mock.calls[0] as any)[0].saleId, venta)).toBe(true);
    const noAnulada = (findOne.mock.calls[1] as any)[0];
    expect(esOid(noAnulada.saleId, venta)).toBe(true);
    expect(noAnulada.status).toEqual({ $ne: 'void' });
    const abiertas = (find.mock.calls[0] as any)[0];
    expect(esOid(abiertas.customerId, cliente)).toBe(true);
    expect(abiertas.status).toEqual({ $in: ['open', 'partial'] });
    expect(chain.sort).toHaveBeenCalledWith({ dueDate: 1, issueDate: 1 });
    const conAjuste = (find.mock.calls[1] as any)[0];
    expect(esOid(conAjuste.customerId, cliente)).toBe(true);
    expect(conAjuste['ajustes.returnId']).toBe('sin_referencia:x');
  });

  it('anularSiSinAbonos es una sola operación condicionada a abierta y sin abonos', async () => {
    const venta = id();
    const findOneAndUpdate = vi.fn(() => exec(doc({ _id: id() })));
    expect(await crea({ findOneAndUpdate }).anularSiSinAbonos(String(venta))).toBe(true);
    const [filtro, cambio] = findOneAndUpdate.mock.calls[0] as any[];
    expect(esOid(filtro.saleId, venta)).toBe(true);
    expect(filtro).toMatchObject({ status: 'open', paidAmount: 0 });
    expect(cambio).toEqual({ $set: { status: 'void' } });

    const sinCaso = vi.fn(() => exec(null));
    expect(await crea({ findOneAndUpdate: sinCaso }).anularSiSinAbonos(String(venta))).toBe(false);
  });

  it('reabrirAnulada solo reabre la anulada sin abonos', async () => {
    const venta = id();
    const updateOne = vi.fn(() => exec({}));
    await crea({ updateOne }).reabrirAnulada(String(venta));
    const [filtro, cambio] = updateOne.mock.calls[0] as any[];
    expect(esOid(filtro.saleId, venta)).toBe(true);
    expect(filtro).toMatchObject({ status: 'void', paidAmount: 0 });
    expect(cambio).toEqual({ $set: { status: 'open' } });
  });

  it('descontar baja el monto y deja constancia, condicionado a lo leído y a no estar anulada', async () => {
    const cuenta = id();
    const findOneAndUpdate = vi.fn(() => exec(doc({ _id: cuenta, amount: 7_000 })));
    const ajuste = { date: '2026-11-30', amount: 3_000, returnId: 'r1', motivo: 'm', userEmail: 'a@b.c' };
    const r = await crea({ findOneAndUpdate }).descontar(
      { id: String(cuenta), amount: 10_000, paidAmount: 7_000 },
      ajuste,
      'paid',
    );
    const [filtro, cambio, opts] = findOneAndUpdate.mock.calls[0] as any[];
    expect(esOid(filtro._id, cuenta)).toBe(true);
    expect(filtro).toMatchObject({ amount: 10_000, paidAmount: 7_000, status: { $ne: 'void' } });
    expect(cambio).toEqual({ $inc: { amount: -3_000 }, $push: { ajustes: ajuste }, $set: { status: 'paid' } });
    expect(opts).toEqual({ new: true });
    expect(r?.id).toBe(String(cuenta));
  });

  it('revertirAjuste devuelve el abono y quita la constancia, por cuenta o por venta', async () => {
    const cuenta = id();
    const venta = id();
    const findOneAndUpdate = vi.fn(() => exec(doc({ _id: cuenta })));
    const repo = crea({ findOneAndUpdate });
    await repo.revertirAjuste({ cuentaId: String(cuenta) }, 'r1', 3_000);
    await repo.revertirAjuste({ ventaId: String(venta) }, 'r1', 3_000);
    const [f1, c1] = findOneAndUpdate.mock.calls[0] as any[];
    expect(esOid(f1._id, cuenta)).toBe(true);
    expect(f1['ajustes.returnId']).toBe('r1');
    expect(c1).toEqual({ $inc: { amount: 3_000 }, $pull: { ajustes: { returnId: 'r1' } } });
    const [f2] = findOneAndUpdate.mock.calls[1] as any[];
    expect(esOid(f2.saleId, venta)).toBe(true);
  });
});
