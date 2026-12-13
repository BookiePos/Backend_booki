import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';

vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: { createForClass: () => ({ index: () => undefined, pre: () => undefined, on: () => undefined }) },
  };
});

import { AsientoMongoRepository } from './asiento.mongo-repository';
import { AsientoYaReversadoError, OrigenVivoDuplicadoError, type NuevoAsiento } from '../../domain/asiento';

const SEDE = '68b0f3c2a1d4e5f6a7b8c9d0';
const ORIGINAL = '68b0f3c2a1d4e5f6a7b8c9e1';

const e11000 = (keyPattern: Record<string, number>) =>
  Object.assign(new Error('E11000 duplicate key error'), { code: 11000, keyPattern });

const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });
const rechazo = (err: unknown) => ({ exec: () => Promise.reject(err) });

/** Documento de Mongoose mínimo: lo que `create` devuelve y `aAsiento` lee. */
const doc = (campos: Record<string, unknown>) => ({
  ...campos,
  toObject: () => ({ _id: new Types.ObjectId(), reversalOf: null, reversedBy: null, ...campos }),
});

const nuevo: NuevoAsiento = {
  date: '2026-10-14',
  sourceType: 'sale',
  sourceId: 'venta-1',
  lines: [
    { accountCode: '1105', accountName: 'Caja', debit: 10_000, credit: 0, sedeId: SEDE },
    { accountCode: '4135', accountName: 'Ingresos', debit: 0, credit: 10_000 },
  ],
  totalDebit: 10_000,
  totalCredit: 10_000,
};

function armar() {
  let seq = 0;
  const counters = {
    findOneAndUpdate: vi.fn(() => exec({ seq: ++seq })),
    create: vi.fn(() => Promise.resolve({})),
  };
  const entries: any = {
    create: vi.fn((d: any) => Promise.resolve(doc(d))),
    findOne: vi.fn(() => exec(null)),
    findById: vi.fn(() => exec(null)),
    find: vi.fn(),
    updateOne: vi.fn(() => exec({ modifiedCount: 1 })),
    aggregate: vi.fn(() => exec([])),
  };
  return { entries, counters, repo: new AsientoMongoRepository(entries, counters as never) };
}

describe('AsientoMongoRepository', () => {
  it('el libro no se edita ni se borra: solo registrar, consultar y reversar', () => {
    const publicos = Object.getOwnPropertyNames(AsientoMongoRepository.prototype).filter(
      (m) => !['constructor', 'nextNumber', 'mayorConsecutivo', 'crearConNumero'].includes(m),
    );
    expect(publicos.sort()).toEqual(
      [
        'aniosConMovimiento',
        'buscarPorId',
        'buscarVivoPorOrigen',
        'listar',
        'registrar',
        'renglonesDeOrigenes',
        'reversar',
        'totalesPorCuenta',
        'totalesPorCuentaYSede',
      ].sort(),
    );
    expect(publicos.join(' ')).not.toMatch(/actualizar|update|borrar|delete|eliminar|editar|guardar|modificar/i);
  });

  describe('registrar', () => {
    it('guarda con el consecutivo AS-n de un contador atómico y la sede como ObjectId', async () => {
      const { repo, entries, counters } = armar();

      const a = await repo.registrar(nuevo);
      const b = await repo.registrar({ ...nuevo, sourceId: 'venta-2' });

      expect([a.number, b.number]).toEqual(['AS-000001', 'AS-000002']);
      expect(counters.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: 'ledger:asiento' },
        { $inc: { seq: 1 } },
        { new: true },
      );
      const guardado = entries.create.mock.calls[0][0];
      expect(guardado.number).toBe('AS-000001');
      expect(guardado.lines[0].sedeId).toBeInstanceOf(Types.ObjectId);
      expect(guardado.lines[1].sedeId).toBeUndefined();
      // Vuelve plano: ids y sedes como texto.
      expect(typeof a.id).toBe('string');
      expect(a._id).toBe(a.id);
      expect(a.lines[0]!.sedeId).toBe(SEDE);
      expect(a.reversalOf).toBeNull();
    });

    it('la primera vez el contador arranca en el mayor consecutivo que ya existe', async () => {
      const { repo, entries, counters } = armar();
      counters.findOneAndUpdate
        .mockReturnValueOnce(exec(null) as never)
        .mockReturnValueOnce(exec({ seq: 42 }) as never);
      entries.aggregate.mockReturnValueOnce(exec([{ max: 41 }]));

      const a = await repo.registrar(nuevo);

      expect(counters.create).toHaveBeenCalledWith({ _id: 'ledger:asiento', seq: 41 });
      expect(a.number).toBe('AS-000042');
    });

    it('si otro posteo estrenó el contador a la vez (E11000), sirve el suyo', async () => {
      const { repo, counters } = armar();
      counters.findOneAndUpdate
        .mockReturnValueOnce(exec(null) as never)
        .mockReturnValueOnce(exec({ seq: 8 }) as never);
      counters.create.mockRejectedValueOnce({ code: 11000 } as never);

      expect((await repo.registrar(nuevo)).number).toBe('AS-000008');
    });

    it('si el número ya está tomado (E11000 sobre number), reintenta con el siguiente', async () => {
      const { repo, entries } = armar();
      entries.create.mockRejectedValueOnce(e11000({ number: 1 }));

      const a = await repo.registrar(nuevo);

      expect(a.number).toBe('AS-000002');
      expect(entries.create).toHaveBeenCalledTimes(2);
    });

    it('no reintenta para siempre: tras 5 choques el error sube', async () => {
      const { repo, entries } = armar();
      entries.create.mockRejectedValue(e11000({ number: 1 }));
      await expect(repo.registrar(nuevo)).rejects.toMatchObject({ code: 11000 });
      expect(entries.create).toHaveBeenCalledTimes(5);
    });

    it('el índice de origen vivo se traduce a OrigenVivoDuplicadoError (sin reintentar)', async () => {
      const { repo, entries } = armar();
      entries.create.mockRejectedValueOnce(e11000({ sourceType: 1, sourceId: 1 }));
      await expect(repo.registrar(nuevo)).rejects.toBeInstanceOf(OrigenVivoDuplicadoError);
      expect(entries.create).toHaveBeenCalledTimes(1);
    });

    it('cualquier otro error sube tal cual', async () => {
      const { repo, entries } = armar();
      entries.create.mockRejectedValueOnce(new Error('sin red'));
      await expect(repo.registrar(nuevo)).rejects.toThrow('sin red');
    });
  });

  describe('reversar', () => {
    const contra: NuevoAsiento = { ...nuevo, sourceType: 'reversal:sale' };

    it('crea el contra-asiento enlazado y marca el original (único puntero mutable)', async () => {
      const { repo, entries } = armar();

      const c = await repo.reversar(ORIGINAL, contra);

      const guardado = entries.create.mock.calls[0][0];
      expect(guardado.reversalOf).toEqual(new Types.ObjectId(ORIGINAL));
      expect(entries.updateOne).toHaveBeenCalledTimes(1);
      const [filtro, cambio] = entries.updateOne.mock.calls[0];
      expect(filtro).toEqual({ _id: new Types.ObjectId(ORIGINAL) });
      expect(Object.keys(cambio.$set)).toEqual(['reversedBy']);
      expect(c.sourceType).toBe('reversal:sale');
    });

    it('si el contra-asiento ya existe pero el original quedó sin puntero, lo repara y avisa', async () => {
      const { repo, entries } = armar();
      const existente = { _id: new Types.ObjectId() };
      entries.create.mockRejectedValueOnce(e11000({ reversalOf: 1 }));
      entries.findOne.mockReturnValueOnce(exec(existente));

      await expect(repo.reversar(ORIGINAL, contra)).rejects.toBeInstanceOf(AsientoYaReversadoError);

      expect(entries.findOne).toHaveBeenCalledWith({ reversalOf: new Types.ObjectId(ORIGINAL) });
      expect(entries.updateOne).toHaveBeenCalledWith(
        { _id: new Types.ObjectId(ORIGINAL), reversedBy: null },
        { $set: { reversedBy: existente._id } },
      );
    });

    it('si no hay contra-asiento que enlazar, no repara nada', async () => {
      const { repo, entries } = armar();
      entries.create.mockRejectedValueOnce(e11000({ reversalOf: 1 }));
      await expect(repo.reversar(ORIGINAL, contra)).rejects.toBeInstanceOf(AsientoYaReversadoError);
      expect(entries.updateOne).not.toHaveBeenCalled();
    });

    it('si la reparación falla, ese error sube', async () => {
      const { repo, entries } = armar();
      entries.create.mockRejectedValueOnce(e11000({ reversalOf: 1 }));
      entries.findOne.mockReturnValueOnce(exec({ _id: new Types.ObjectId() }));
      entries.updateOne.mockReturnValueOnce(rechazo(new Error('sin red')));
      await expect(repo.reversar(ORIGINAL, contra)).rejects.toThrow('sin red');
    });

    it('un error distinto al de la reversa única sube sin tocar el original', async () => {
      const { repo, entries } = armar();
      entries.create.mockRejectedValueOnce(new Error('boom'));
      await expect(repo.reversar(ORIGINAL, contra)).rejects.toThrow('boom');
      expect(entries.updateOne).not.toHaveBeenCalled();
    });
  });

  describe('consultas', () => {
    it('busca el origen solo entre asientos vivos: original y sin reversar', async () => {
      const { repo, entries } = armar();
      expect(await repo.buscarVivoPorOrigen('expense', 'g-1')).toBeNull();
      expect(entries.findOne).toHaveBeenCalledWith({
        sourceType: 'expense',
        sourceId: 'g-1',
        reversalOf: null,
        reversedBy: null,
      });
    });

    it('buscarPorId devuelve null si no existe', async () => {
      const { repo } = armar();
      expect(await repo.buscarPorId(ORIGINAL)).toBeNull();
    });

    describe('listar con sedeIds', () => {
      const S1 = '64b000000000000000000001';
      const S2 = '64b000000000000000000002';
      let chain: { sort: any; limit: any; exec: any };
      const conCadena = () => {
        const base = armar();
        chain = { sort: vi.fn(() => chain), limit: vi.fn(() => chain), exec: vi.fn(async () => []) };
        base.entries.find.mockReturnValue(chain);
        return base;
      };

      it('construye el filtro: hay renglones y ninguno cae fuera de las sedes (o sin sede)', async () => {
        const { repo, entries } = conCadena();
        await repo.listar({ sedeIds: [S1, S2], limit: 200 });
        const filter = entries.find.mock.calls[0][0];
        expect(filter['lines.0']).toEqual({ $exists: true });
        const nin = filter.lines.$not.$elemMatch.sedeId.$nin;
        expect(nin.every((id: unknown) => id instanceof Types.ObjectId)).toBe(true);
        expect(nin.map(String)).toEqual([S1, S2]);
        expect(chain.sort).toHaveBeenCalledWith({ date: -1, createdAt: -1 });
        expect(chain.limit).toHaveBeenCalledWith(200);
      });

      it('se combina con los demás filtros', async () => {
        const { repo, entries } = conCadena();
        await repo.listar({
          sedeIds: [S1],
          sourceType: 'sale',
          accountCode: '1105',
          from: '2026-01-01',
          limit: 50,
        });
        const filter = entries.find.mock.calls[0][0];
        expect(filter.sourceType).toBe('sale');
        expect(filter['lines.accountCode']).toBe('1105');
        expect(filter.date).toEqual({ $gte: '2026-01-01' });
        expect(chain.limit).toHaveBeenCalledWith(50);
      });

      it('lista de sedes vacía: [] sin consultar', async () => {
        const { repo, entries } = conCadena();
        expect(await repo.listar({ sedeIds: [], limit: 10 })).toEqual([]);
        expect(entries.find).not.toHaveBeenCalled();
      });

      it('ids que no son ObjectId se descartan; si no queda ninguno, [] sin consultar', async () => {
        const { repo, entries } = conCadena();
        expect(await repo.listar({ sedeIds: ['zzz'], limit: 10 })).toEqual([]);
        expect(entries.find).not.toHaveBeenCalled();
        await repo.listar({ sedeIds: ['zzz', S1], limit: 10 });
        const nin = entries.find.mock.calls[0][0].lines.$not.$elemMatch.sedeId.$nin;
        expect(nin.map(String)).toEqual([S1]);
      });

      it('sin sedeIds el filtro no toca los renglones (dueño: empresa entera)', async () => {
        const { repo, entries } = conCadena();
        await repo.listar({ limit: 10 });
        const filter = entries.find.mock.calls[0][0];
        expect(filter.lines).toBeUndefined();
        expect(filter['lines.0']).toBeUndefined();
      });
    });

    it('renglonesDeOrigenes pide solo los renglones de esos orígenes que tocan la cuenta', async () => {
      const { repo, entries } = armar();
      const sede = new Types.ObjectId();
      entries.find.mockReturnValue({
        select: vi.fn(() => ({
          exec: async () => [
            doc({ lines: [{ accountCode: '2408', accountName: 'IVA', debit: 1_900, credit: 0, sedeId: sede }] }),
          ],
        })),
      });

      const lines = await repo.renglonesDeOrigenes({ from: '2026-10-01', to: '2026-10-31' }, ['purchase_receipt'], '2408');

      expect(entries.find).toHaveBeenCalledWith({
        date: { $gte: '2026-10-01', $lte: '2026-10-31' },
        sourceType: { $in: ['purchase_receipt'] },
        'lines.accountCode': '2408',
      });
      expect(lines).toEqual([{ accountCode: '2408', accountName: 'IVA', debit: 1_900, credit: 0, sedeId: String(sede) }]);
    });
  });

  describe('agregaciones', () => {
    it('totalesPorCuenta: rango, orígenes excluidos y sede, agrupado por cuenta', async () => {
      const { repo, entries } = armar();
      entries.aggregate.mockReturnValueOnce(exec([{ _id: '1105', debit: 5, credit: 2 }]));

      const r = await repo.totalesPorCuenta({
        from: '2026-01-01',
        to: '2026-12-31',
        sedeId: SEDE,
        excluirOrigenes: ['cierre_anual'],
      });

      const pipeline = entries.aggregate.mock.calls[0][0];
      expect(pipeline[0]).toEqual({
        $match: { date: { $gte: '2026-01-01', $lte: '2026-12-31' }, sourceType: { $nin: ['cierre_anual'] } },
      });
      expect(pipeline[1]).toEqual({ $unwind: '$lines' });
      expect(pipeline[2].$match['lines.sedeId']).toEqual(new Types.ObjectId(SEDE));
      expect(pipeline[3].$group).toMatchObject({ _id: '$lines.accountCode' });
      expect(r).toEqual([{ code: '1105', debit: 5, credit: 2 }]);
    });

    it('totalesPorCuentaYSede: todo hasta la fecha, por cuenta y sede (null = nivel empresa)', async () => {
      const { repo, entries } = armar();
      const sede = new Types.ObjectId(SEDE);
      entries.aggregate.mockReturnValueOnce(
        exec([
          { _id: { code: '4135', sede }, debit: 0, credit: 9 },
          { _id: { code: '5105' }, debit: 4, credit: 0 },
        ]),
      );

      const r = await repo.totalesPorCuentaYSede('2025-12-31');

      expect(entries.aggregate.mock.calls[0][0][0]).toEqual({ $match: { date: { $lte: '2025-12-31' } } });
      expect(r).toEqual([
        { code: '4135', sedeId: SEDE, debit: 0, credit: 9 },
        { code: '5105', sedeId: null, debit: 4, credit: 0 },
      ]);
    });

    it('aniosConMovimiento: años como número, descartando lo que no lo es', async () => {
      const { repo, entries } = armar();
      entries.aggregate.mockReturnValueOnce(exec([{ _id: '2025' }, { _id: 'xxxx' }, { _id: '2026' }]));
      expect(await repo.aniosConMovimiento()).toEqual([2025, 2026]);
    });
  });
});
