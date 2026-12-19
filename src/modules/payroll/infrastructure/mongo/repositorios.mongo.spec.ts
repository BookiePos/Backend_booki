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

import {
  LiquidacionAprobadaDuplicadaError,
  PagoPrestacionDuplicadoError,
  QuincenaDuplicadaError,
} from '../../domain/nomina';
import { CorridaNominaMongoRepository } from './corrida-nomina.mongo-repository';
import { DeduccionNominaMongoRepository } from './deduccion-nomina.mongo-repository';
import { LiquidacionMongoRepository } from './liquidacion.mongo-repository';
import { NovedadNominaMongoRepository } from './novedad-nomina.mongo-repository';
import { PagoPrestacionMongoRepository } from './pago-prestacion.mongo-repository';
import { ParametrosNominaMongoRepository } from './parametros-nomina.mongo-repository';
import { QuincenaNominaMongoRepository } from './quincena-nomina.mongo-repository';

/**
 * Con Mongoose 9 los `@Prop({ type: Types.ObjectId })` quedan Mixed y NO
 * convierten cadenas. Los servicios guardaban y filtraban con ObjectId; estas
 * pruebas fijan que los repositorios hacen lo mismo con las referencias que les
 * llegan como cadena (si no, lo guardado dejaría de coincidir con los filtros).
 */
const id = () => new Types.ObjectId();
const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });
const consulta = <T>(valor: T) => {
  const c: any = { exec: () => Promise.resolve(valor) };
  for (const m of ['select', 'sort', 'limit', 'lean']) c[m] = vi.fn(() => c);
  return c;
};
const doc = (campos: Record<string, unknown>): any => {
  const d: any = {
    ...campos,
    set: vi.fn((k: string, v: unknown) => {
      d[k] = v;
    }),
    toObject: () => {
      const { set: _a, toObject: _b, save: _c, ...resto } = d;
      return resto;
    },
    save: vi.fn(async () => undefined),
  };
  return d;
};
const esOid = (v: unknown, esperado: Types.ObjectId) => v instanceof Types.ObjectId && v.equals(esperado);
const todosOid = (vs: unknown[]) => vs.every((v) => v instanceof Types.ObjectId);
const duplicado = (keyPattern?: Record<string, number>) =>
  Object.assign(new Error('E11000 duplicate key'), { code: 11000, ...(keyPattern ? { keyPattern } : {}) });

const colilla = (sedeId?: string) => ({
  employeeId: 'e1',
  employeeName: 'Ana',
  sedeId,
  salarioBase: 1,
  salaryType: 'ordinario',
  diasTrabajados: 30,
  breakdown: {} as never,
  otrasDeduccionesDetalle: [],
  totalDevengado: 1,
  totalDeducciones: 0,
  netoPagar: 1,
  costoEmpleador: 1,
});
const totales = { devengado: 1, deducciones: 0, neto: 1, aportes: 0, provisiones: 0, costo: 1 };

describe('CorridaNominaMongoRepository · referencias como ObjectId', () => {
  it('crear guarda sedeId y el de cada colilla como ObjectId; la consolidada lleva null', async () => {
    const sede = id();
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };
    const repo = new CorridaNominaMongoRepository(model);

    const r = await repo.crear({
      period: '2026-10',
      coverage: 'sede',
      sedeId: sede.toString(),
      status: 'borrador',
      slips: [colilla(sede.toString()), colilla(undefined)],
      totals: totales,
    });
    const g = model.create.mock.calls[0][0];
    expect(esOid(g.sedeId, sede)).toBe(true);
    expect(esOid(g.slips[0].sedeId, sede)).toBe(true);
    expect(g.slips[1].sedeId).toBeUndefined();
    // Hacia fuera, cadenas.
    expect(r.sedeId).toBe(sede.toString());
    expect(r.slips[0]!.sedeId).toBe(sede.toString());
    expect(r._id).toBe(r.id);

    await repo.crear({ period: '2026-10', coverage: 'all', sedeId: null, status: 'borrador', slips: [], totals: totales });
    expect(model.create.mock.calls[1][0].sedeId).toBeNull();
  });

  it('buscarPorPeriodoCobertura filtra con ObjectId, o con null para la consolidada', async () => {
    const sede = id();
    const model: any = { findOne: vi.fn(() => exec(null)) };
    const repo = new CorridaNominaMongoRepository(model);
    await repo.buscarPorPeriodoCobertura('2026-10', 'sede', sede.toString());
    expect(esOid(model.findOne.mock.calls[0][0].sedeId, sede)).toBe(true);
    await repo.buscarPorPeriodoCobertura('2026-10', 'all', null);
    expect(model.findOne.mock.calls[1][0]).toEqual({ period: '2026-10', coverage: 'all', sedeId: null });
  });

  it('reemplazarCalculo vuelve a guardar el sedeId de las colillas como ObjectId', async () => {
    const sede = id();
    const existente = doc({ _id: id(), slips: [], totals: {} });
    const repo = new CorridaNominaMongoRepository({ findById: vi.fn(() => exec(existente)) } as any);
    await repo.reemplazarCalculo(String(existente._id), { slips: [colilla(sede.toString())], totals: totales });
    expect(esOid(existente.slips[0].sedeId, sede)).toBe(true);
    expect(existente.totals).toEqual(totales);
    expect(existente.save).toHaveBeenCalledOnce();
  });

  it('cerrar y reabrir mueven el estado, la fecha de cierre y el pago', async () => {
    const existente = doc({ _id: id(), status: 'borrador' });
    const repo = new CorridaNominaMongoRepository({ findById: vi.fn(() => exec(existente)) } as any);
    const cierre = new Date();
    const pago = { medio: '10', fecha: '2026-10-31' };
    await repo.cerrar(String(existente._id), { closedAt: cierre, pago });
    expect(existente).toMatchObject({ status: 'cerrada', closedAt: cierre, pago });
    await repo.reabrir(String(existente._id));
    expect(existente.status).toBe('borrador');
    expect(existente.closedAt).toBeUndefined();
    expect(existente.pago).toBeUndefined();
    expect(await repo.cerrar('no-es-id', { closedAt: cierre })).toBeNull();
  });

  it('listarResumen limita a las corridas por sede con ObjectId y no trae las colillas', async () => {
    const sede = id();
    const c = consulta([]);
    const model: any = { find: vi.fn(() => c) };
    const repo = new CorridaNominaMongoRepository(model);
    await repo.listarResumen([sede.toString()]);
    const f = model.find.mock.calls[0][0];
    expect(f.coverage).toBe('sede');
    expect(todosOid(f.sedeId.$in)).toBe(true);
    expect(c.select).toHaveBeenCalledWith('-slips');
    await repo.listarResumen(null);
    expect(model.find.mock.calls[1][0]).toEqual({});
  });

  it('colillasDeEmpleado devuelve solo las colillas de ese empleado, con las referencias en cadena', async () => {
    const sede = id();
    const model: any = {
      find: vi.fn(() =>
        consulta([
          { period: '2026-10', slips: [{ employeeId: 'e1', sedeId: sede, diasTrabajados: 30 }, { employeeId: 'e2', diasTrabajados: 5 }] },
        ]),
      ),
    };
    const r = await new CorridaNominaMongoRepository(model).colillasDeEmpleado({
      employeeId: 'e1',
      periodos: ['2026-10'],
      estados: ['cerrada'],
    });
    expect(model.find.mock.calls[0][0]).toEqual({
      period: { $in: ['2026-10'] },
      status: { $in: ['cerrada'] },
      'slips.employeeId': 'e1',
    });
    expect(r).toEqual([{ period: '2026-10', slips: [{ employeeId: 'e1', sedeId: sede.toString(), diasTrabajados: 30 }] }]);
  });
});

describe('DeduccionNominaMongoRepository · referencias como ObjectId', () => {
  const nueva = (sedeId?: string) => ({
    employeeId: 'e1',
    employeeName: 'Ana',
    sedeId,
    concept: 'almuerzo',
    amount: 1000,
    date: '2026-10-01',
    status: 'pending' as const,
    source: 'manual' as const,
  });

  it('crear guarda sedeId como ObjectId', async () => {
    const sede = id();
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };
    const r = await new DeduccionNominaMongoRepository(model).crear(nueva(sede.toString()));
    expect(esOid(model.create.mock.calls[0][0].sedeId, sede)).toBe(true);
    expect(r.sedeId).toBe(sede.toString());
    await new DeduccionNominaMongoRepository(model).crear(nueva(undefined));
    expect(model.create.mock.calls[1][0].sedeId).toBeUndefined();
  });

  it('aplicarACorrida marca con appliedRunId ObjectId, condicionado a que sigan aprobadas, y devuelve cuántas', async () => {
    const [a, b, corrida] = [id(), id(), id()];
    const model: any = { updateMany: vi.fn(() => exec({ matchedCount: 1 })) };
    const n = await new DeduccionNominaMongoRepository(model).aplicarACorrida([a.toString(), b.toString()], corrida.toString(), '2026-10');
    const [filtro, update] = model.updateMany.mock.calls[0];
    expect(todosOid(filtro._id.$in)).toBe(true);
    expect(filtro.status).toBe('approved');
    expect(update.$set.status).toBe('applied');
    expect(esOid(update.$set.appliedRunId, corrida)).toBe(true);
    expect(update.$set.appliedPeriod).toBe('2026-10');
    expect(n).toBe(1);
  });

  it('soltarDeCorrida y listarAplicadasDe filtran por appliedRunId ObjectId', async () => {
    const corrida = id();
    const model: any = { updateMany: vi.fn(() => exec({})), find: vi.fn(() => consulta([])) };
    const repo = new DeduccionNominaMongoRepository(model);
    await repo.soltarDeCorrida(corrida.toString());
    expect(esOid(model.updateMany.mock.calls[0][0].appliedRunId, corrida)).toBe(true);
    expect(model.updateMany.mock.calls[0][1]).toEqual({
      $set: { status: 'approved' },
      $unset: { appliedRunId: '', appliedPeriod: '' },
    });
    await repo.listarAplicadasDe(corrida.toString());
    expect(esOid(model.find.mock.calls[0][0].appliedRunId, corrida)).toBe(true);
  });

  it('listar limita por sedes con ObjectId', async () => {
    const sede = id();
    const model: any = { find: vi.fn(() => consulta([])) };
    await new DeduccionNominaMongoRepository(model).listar({ sedeIds: [sede.toString()], employeeId: 'e1', status: 'approved' });
    const f = model.find.mock.calls[0][0];
    expect(todosOid(f.sedeId.$in)).toBe(true);
    expect(f).toMatchObject({ employeeId: 'e1', status: 'approved' });
  });

  describe('crearArrastreSiNoExiste', () => {
    const arrastre = (sedeId?: string) => ({
      corridaId: id().toString(),
      employeeId: 'e1',
      employeeName: 'Ana',
      sedeId,
      concept: 'Saldo a cargo de nómina 2026-09',
      amount: 50_000,
      date: '2026-10-01',
      note: 'n',
    });

    it('hace un upsert por (origen, corrida, empleado) y guarda sedeId como ObjectId', async () => {
      const sede = id();
      const model: any = { updateOne: vi.fn(() => exec({})) };
      const a = arrastre(sede.toString());
      expect(await new DeduccionNominaMongoRepository(model).crearArrastreSiNoExiste(a)).toBe(true);
      const [filtro, update, opciones] = model.updateOne.mock.calls[0];
      expect(filtro).toEqual({ source: 'arrastre', sourceId: a.corridaId, employeeId: 'e1' });
      expect(esOid(update.$setOnInsert.sedeId, sede)).toBe(true);
      expect(update.$setOnInsert).toMatchObject({ status: 'approved', amount: 50_000, date: '2026-10-01' });
      expect(opciones).toEqual({ upsert: true });
    });

    it('el choque con el índice único (cierre simultáneo) cuenta como «ya existía»; otro error se propaga', async () => {
      const keys = { source: 1, sourceId: 1, employeeId: 1 };
      const choca: any = { updateOne: vi.fn(() => ({ exec: () => Promise.reject(duplicado(keys)) })) };
      expect(await new DeduccionNominaMongoRepository(choca).crearArrastreSiNoExiste(arrastre())).toBe(false);
      const otroIndice: any = { updateOne: vi.fn(() => ({ exec: () => Promise.reject(duplicado({ otro: 1 })) })) };
      await expect(new DeduccionNominaMongoRepository(otroIndice).crearArrastreSiNoExiste(arrastre())).rejects.toThrow('E11000');
    });
  });

  it('anularArrastres cancela y renombra sourceId para salir del índice único', async () => {
    const model: any = { updateMany: vi.fn(() => exec({})) };
    await new DeduccionNominaMongoRepository(model).anularArrastres('c1');
    expect(model.updateMany).toHaveBeenCalledWith(
      { source: 'arrastre', sourceId: 'c1', status: { $in: ['pending', 'approved'] } },
      { $set: { status: 'cancelled' }, $rename: { sourceId: 'sourceIdAnulado' } },
    );
  });
});

describe('NovedadNominaMongoRepository', () => {
  it('crear guarda sedeId como ObjectId; los filtros de cruce y el descarte por _id usan los tipos de antes', async () => {
    const sede = id();
    const propia = id();
    const model: any = {
      create: vi.fn(async (d: any) => doc({ _id: id(), ...d })),
      find: vi.fn(() => exec([])),
    };
    const repo = new NovedadNominaMongoRepository(model);
    const r = await repo.crear({
      employeeId: 'e1',
      sedeId: sede.toString(),
      tipo: 'vacaciones',
      fechaInicio: '2026-10-01',
      fechaFin: '2026-10-05',
      estado: 'activa',
    });
    expect(esOid(model.create.mock.calls[0][0].sedeId, sede)).toBe(true);
    expect(r.sedeId).toBe(sede.toString());

    await repo.listarCruzadasSalvo(propia.toString(), 'e1', '2026-10-01', '2026-10-05');
    expect(esOid(model.find.mock.calls[0][0]._id.$ne, propia)).toBe(true);
  });

  it('anular es condicional a que siga activa', async () => {
    const n = id();
    const model: any = { findOneAndUpdate: vi.fn(() => exec(null)) };
    expect(await new NovedadNominaMongoRepository(model).anular(n.toString(), 'a@b.co')).toBeNull();
    const [filtro, update, opciones] = model.findOneAndUpdate.mock.calls[0];
    expect(esOid(filtro._id, n)).toBe(true);
    expect(filtro.estado).toBe('activa');
    expect(update.$set).toMatchObject({ estado: 'anulada', anuladaPor: 'a@b.co' });
    expect(opciones).toEqual({ new: true });
  });
});

describe('LiquidacionMongoRepository', () => {
  const nueva = (sedeId?: string) => ({
    employeeId: 'e1',
    sedeId,
    fechaInicio: '2024-01-01',
    fechaRetiro: '2026-10-20',
    motivo: 'renuncia',
    salarioBase: 1,
    salaryType: 'ordinario',
    breakdown: {} as never,
    estado: 'borrador' as const,
  });

  it('crear guarda sedeId como ObjectId', async () => {
    const sede = id();
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };
    const r = await new LiquidacionMongoRepository(model).crear(nueva(sede.toString()));
    expect(esOid(model.create.mock.calls[0][0].sedeId, sede)).toBe(true);
    expect(r.sedeId).toBe(sede.toString());
  });

  it('aprobar es condicional a borrador y traduce el índice único a un error de dominio', async () => {
    const l = id();
    const model: any = { findOneAndUpdate: vi.fn(() => exec(doc({ _id: l, estado: 'aprobada' }))) };
    const repo = new LiquidacionMongoRepository(model);
    const r = await repo.aprobar(l.toString(), { medio: '47', fecha: '2026-10-25' }, 'o@x.co');
    const [filtro, update] = model.findOneAndUpdate.mock.calls[0];
    expect(esOid(filtro._id, l)).toBe(true);
    expect(filtro.estado).toBe('borrador');
    expect(update.$set).toMatchObject({ estado: 'aprobada', pago: { medio: '47', fecha: '2026-10-25' }, aprobadaPor: 'o@x.co' });
    expect(r?.estado).toBe('aprobada');

    const dup: any = { findOneAndUpdate: vi.fn(() => ({ exec: () => Promise.reject(duplicado()) })) };
    await expect(new LiquidacionMongoRepository(dup).aprobar(l.toString(), { medio: '47', fecha: 'x' }, undefined)).rejects.toBeInstanceOf(
      LiquidacionAprobadaDuplicadaError,
    );
    const nada: any = { findOneAndUpdate: vi.fn(() => exec(null)) };
    expect(await new LiquidacionMongoRepository(nada).aprobar(l.toString(), { medio: '47', fecha: 'x' }, undefined)).toBeNull();
  });

  it('anular excluye las ya anuladas', async () => {
    const model: any = { findOneAndUpdate: vi.fn(() => exec(null)) };
    await new LiquidacionMongoRepository(model).anular(id().toString(), undefined);
    expect(model.findOneAndUpdate.mock.calls[0][0].estado).toEqual({ $ne: 'anulada' });
  });
});

describe('QuincenaNominaMongoRepository · referencias como ObjectId', () => {
  const linea = (sedeId?: string) => ({
    employeeId: 'e1',
    sedeId,
    dias: 15,
    sueldo: 1,
    auxilioTransporte: 0,
    recargos: 0,
    horasExtra: 0,
    salud: 0,
    pension: 0,
    fsp: 0,
    neto: 1,
  });
  const nueva = (sedeId: string | null, lineas: ReturnType<typeof linea>[]) => ({
    period: '2026-10',
    coverage: sedeId ? 'sede' : 'all',
    sedeId,
    estado: 'pagada' as const,
    pago: { medio: '10', fecha: '2026-10-15' },
    lineas,
    total: 1,
  });

  it('crear guarda sedeId y el de cada línea como ObjectId; toda la empresa lleva null', async () => {
    const sede = id();
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };
    const repo = new QuincenaNominaMongoRepository(model);
    const r = await repo.crear(nueva(sede.toString(), [linea(sede.toString())]));
    const g = model.create.mock.calls[0][0];
    expect(esOid(g.sedeId, sede)).toBe(true);
    expect(esOid(g.lineas[0].sedeId, sede)).toBe(true);
    expect(r.sedeId).toBe(sede.toString());
    expect(r.lineas[0]!.sedeId).toBe(sede.toString());

    await repo.crear(nueva(null, [linea(undefined)]));
    expect(model.create.mock.calls[1][0].sedeId).toBeNull();
    expect(model.create.mock.calls[1][0].lineas[0].sedeId).toBeUndefined();
  });

  it('el doble clic (índice quincena_viva_unica) da el error de dominio; otro duplicado se propaga', async () => {
    const keys = { period: 1, 'lineas.employeeId': 1 };
    const choca: any = { create: vi.fn(() => Promise.reject(duplicado(keys))) };
    await expect(new QuincenaNominaMongoRepository(choca).crear(nueva(null, [linea()]))).rejects.toBeInstanceOf(QuincenaDuplicadaError);
    const otro: any = { create: vi.fn(() => Promise.reject(duplicado({ otro: 1 }))) };
    await expect(new QuincenaNominaMongoRepository(otro).crear(nueva(null, [linea()]))).rejects.toThrow('E11000');
  });

  it('listar limita por sedes con ObjectId y solo las de cobertura por sede', async () => {
    const sede = id();
    const model: any = { find: vi.fn(() => consulta([])) };
    const repo = new QuincenaNominaMongoRepository(model);
    await repo.listar({ period: '2026-10', sedeIds: [sede.toString()] });
    const f = model.find.mock.calls[0][0];
    expect(f).toMatchObject({ period: '2026-10', coverage: 'sede' });
    expect(todosOid(f.sedeId.$in)).toBe(true);
    await repo.listar({ sedeIds: null });
    expect(model.find.mock.calls[1][0]).toEqual({});
  });

  it('anular y restaurar mueven el estado y sus huellas', async () => {
    const existente = doc({ _id: id(), estado: 'pagada' });
    const repo = new QuincenaNominaMongoRepository({ findById: vi.fn(() => exec(existente)) } as any);
    const cuando = new Date();
    await repo.anular(String(existente._id), { anuladaPor: 'a@b.co', anuladaEn: cuando, motivoAnulacion: 'error' });
    expect(existente).toMatchObject({ estado: 'anulada', anuladaPor: 'a@b.co', anuladaEn: cuando, motivoAnulacion: 'error' });
    await repo.restaurar(String(existente._id));
    expect(existente.estado).toBe('pagada');
    expect(existente.anuladaPor).toBeUndefined();
  });
});

describe('PagoPrestacionMongoRepository · referencias como ObjectId', () => {
  const nuevo = (sedeId?: string) => ({
    employeeId: 'e1',
    sedeId,
    tipo: 'prima' as const,
    monto: 1,
    retencionFuente: 0,
    periodoDesde: '2026-01-01',
    periodoHasta: '2026-06-30',
    dias: 180,
    pago: { medio: '47', fecha: '2026-06-15' },
    estado: 'registrado' as const,
  });

  it('crear guarda sedeId como ObjectId y traduce el índice único', async () => {
    const sede = id();
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };
    const r = await new PagoPrestacionMongoRepository(model).crear(nuevo(sede.toString()));
    expect(esOid(model.create.mock.calls[0][0].sedeId, sede)).toBe(true);
    expect(r.sedeId).toBe(sede.toString());

    const dup: any = { create: vi.fn(() => Promise.reject(duplicado())) };
    await expect(new PagoPrestacionMongoRepository(dup).crear(nuevo())).rejects.toBeInstanceOf(PagoPrestacionDuplicadoError);
  });

  it('buscarVivo y buscarCruzado solo miran los registrados; el cruce usa $lte/$gte', async () => {
    const model: any = { findOne: vi.fn(() => consulta(null)) };
    const repo = new PagoPrestacionMongoRepository(model);
    await repo.buscarVivo('e1', 'prima', '2026-01-01', '2026-06-30');
    expect(model.findOne.mock.calls[0][0]).toEqual({
      employeeId: 'e1',
      tipo: 'prima',
      estado: 'registrado',
      periodoDesde: '2026-01-01',
      periodoHasta: '2026-06-30',
    });
    await repo.buscarCruzado('e1', 'prima', '2026-03-01', '2026-09-30');
    expect(model.findOne.mock.calls[1][0]).toMatchObject({
      estado: 'registrado',
      periodoDesde: { $lte: '2026-09-30' },
      periodoHasta: { $gte: '2026-03-01' },
    });
  });

  it('listar filtra por año de la fecha de pago, anulados y empleados visibles', async () => {
    const model: any = { find: vi.fn(() => consulta([])) };
    const repo = new PagoPrestacionMongoRepository(model);
    await repo.listar({ anio: '2026' });
    expect(model.find.mock.calls[0][0]).toEqual({ 'pago.fecha': { $gte: '2026-01-01', $lte: '2026-12-31' }, estado: 'registrado' });
    await repo.listar({ employeeIds: ['e1'], incluirAnulados: true });
    expect(model.find.mock.calls[1][0]).toEqual({ employeeId: { $in: ['e1'] } });
  });

  it('anular es condicional a registrado y solo guarda el motivo si lo hay', async () => {
    const p = id();
    const model: any = { findOneAndUpdate: vi.fn(() => consulta(null)) };
    const repo = new PagoPrestacionMongoRepository(model);
    const cuando = new Date();
    await repo.anular(p.toString(), { anuladoPor: 'o@x.co', anuladoEn: cuando });
    const [filtro, update] = model.findOneAndUpdate.mock.calls[0];
    expect(esOid(filtro._id, p)).toBe(true);
    expect(filtro.estado).toBe('registrado');
    expect(update.$set).toEqual({ estado: 'anulado', anuladoPor: 'o@x.co', anuladoEn: cuando });
    await repo.anular(p.toString(), { anuladoPor: 'o@x.co', anuladoEn: cuando, motivoAnulacion: 'mal digitado' });
    expect(model.findOneAndUpdate.mock.calls[1][1].$set.motivoAnulacion).toBe('mal digitado');
  });
});

describe('ParametrosNominaMongoRepository', () => {
  it('actualizar pasa cada clave por el setter del esquema, también las que valen undefined', async () => {
    const existente = doc({ _id: id(), smmlv: 1, exoneracionConfirmada: false });
    const repo = new ParametrosNominaMongoRepository({ findById: vi.fn(() => exec(existente)) } as any);
    const r = await repo.actualizar(String(existente._id), { smmlv: 2, exoneracionConfirmada: true, uvt: undefined });
    expect(existente).toMatchObject({ smmlv: 2, exoneracionConfirmada: true });
    expect(existente.set).toHaveBeenCalledWith('uvt', undefined);
    expect(existente.save).toHaveBeenCalledOnce();
    expect(r?.id).toBe(String(existente._id));
    expect(await repo.actualizar('no-es-id', { smmlv: 3 })).toBeNull();
  });
});

describe('CorridaNominaMongoRepository · lectura para finanzas', () => {
  it('ultimaDeAlcance con sedes: las de esas sedes (ObjectId) y las consolidadas, la más reciente', async () => {
    const sede = new Types.ObjectId();
    const exec = () => Promise.resolve(null);
    const sort = vi.fn(() => ({ exec }));
    const select = vi.fn(() => ({ sort }));
    const findOne = vi.fn(() => ({ select }));
    await new CorridaNominaMongoRepository({ findOne } as any).ultimaDeAlcance([String(sede)]);
    const filtro = (findOne.mock.calls[0] as any)[0];
    expect(filtro.$or[0].coverage).toBe('sede');
    expect(filtro.$or[0].sedeId.$in[0]).toBeInstanceOf(Types.ObjectId);
    expect(filtro.$or[1]).toEqual({ coverage: 'all' });
    expect(sort).toHaveBeenCalledWith({ period: -1, createdAt: -1 });
    expect(select).toHaveBeenCalledWith('-slips');
  });

  it('ultimaDeAlcance sin restricción no filtra', async () => {
    const findOne = vi.fn(() => ({ select: () => ({ sort: () => ({ exec: () => Promise.resolve(null) }) }) }));
    expect(await new CorridaNominaMongoRepository({ findOne } as any).ultimaDeAlcance(null)).toBeNull();
    expect((findOne.mock.calls[0] as any)[0]).toEqual({});
  });
});
