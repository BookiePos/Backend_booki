import { beforeEach, describe, expect, it, vi } from 'vitest';

// Los repositorios Mongo importan los esquemas: se neutralizan los decoradores.
vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: { createForClass: () => ({ index: () => undefined, pre: () => undefined }) },
  };
});

const consolidar = vi.fn();
vi.mock('../domain/nomina/consolidar', () => ({ consolidarNominaMes: (e: unknown) => consolidar(e) }));

import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { LOTE_EMISION_MAX, NominaPeriodoService } from './nomina-periodo.service';
import { TenantContext } from '../../../shared/tenancy/tenant-context';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import {
  CorridaNominaMongoRepository,
  DeduccionNominaMongoRepository,
  LiquidacionMongoRepository,
  PagoPrestacionMongoRepository,
  QuincenaNominaMongoRepository,
  repoDocumentosNomina,
  repoSedes,
} from '../testing/repos-sobre-modelos.test';

const SEDE = new Types.ObjectId();
const OTRA_SEDE = new Types.ObjectId();
const E1 = new Types.ObjectId();
const E2 = new Types.ObjectId();
const E3 = new Types.ObjectId();
const owner = { userId: 'u', email: 'o@x.co', name: 'O', role: 'owner', permissions: [], sedeIds: [] } as unknown as JwtUser;
const soloOtra = { ...owner, role: 'cashier', sedeIds: [OTRA_SEDE.toString()] } as unknown as JwtUser;
const EMISOR = { _id: new Types.ObjectId(), nitNorm: '900123456', razonSocial: 'X SAS', nitDv: '7', direccion: 'Cl 1', municipioDane: '05001' };

const slip = (id: Types.ObjectId, nombre: string) => ({ employeeId: id.toString(), employeeName: nombre, diasTrabajados: 30, breakdown: {} });
const run = (status: string, ids: [Types.ObjectId, string][], sedeId: Types.ObjectId = SEDE) => ({
  _id: new Types.ObjectId(),
  period: '2026-10',
  coverage: 'sede',
  status,
  sedeId,
  slips: ids.map(([i, n]) => slip(i, n)),
});
const emp = (id: Types.ObjectId, doc: string) => {
  // El servicio de empleados entrega objetos planos (id y sede como cadena).
  return { id: id.toString(), _id: id.toString(), docNumber: doc, firstName: 'N', lastName: 'A', sedeId: SEDE.toString() };
};
const lean = <T>(v: T): any => {
  const q: any = { lean: () => q, select: () => q, sort: () => q, limit: () => q, exec: async () => v };
  return q;
};

const SEDE2 = new Types.ObjectId();

function armar(corridas: any[], docs: any[] = [], sedesEmisor: Types.ObjectId[] = [SEDE], liquidaciones: any[] = [], prestaciones: any[] = []) {
  const auditoria: any[] = [];
  const consultas: any[] = [];
  const emitir = vi.fn(async (modelo: any) => ({
    documentoId: new Types.ObjectId().toString(),
    fullNumber: 'NE1',
    dianStatus: 'accepted',
    transmitido: true,
    mensajes: [],
    intentos: 1,
    _modelo: modelo,
  }));
  const docsModel = {
    find: (f: any) => {
      consultas.push(f);
      return lean(docs);
    },
    findById: (id: string) => ({ exec: async () => docs.find((d) => String(d._id) === id) ?? null }),
    findOne: () => lean(docs[0] ?? null),
    updateOne: () => ({ exec: async () => undefined }),
  };
  const s = new NominaPeriodoService(
    repoDocumentosNomina(docsModel),
    new CorridaNominaMongoRepository({ find: () => lean(corridas) } as never),
    new DeduccionNominaMongoRepository({ find: () => lean([]) } as never),
    repoSedes({ find: () => lean(sedesEmisor.map((_id) => ({ _id }))) }),
    { list: async () => [emp(E1, '111'), emp(E2, '222'), emp(E3, '333')] } as any,
    { obtenerPorSede: async () => EMISOR } as any,
    { emitir } as any,
    { record: async (r: any) => auditoria.push(r) } as any,
    { number: async (_k: string, fallback: number) => fallback } as any,
    new LiquidacionMongoRepository({
      findOne: (f: any) => lean(liquidaciones.find((l) => l.employeeId === f.employeeId && l.estado === f.estado) ?? null),
    } as never),
    new PagoPrestacionMongoRepository({ find: () => lean(prestaciones) } as never),
    new QuincenaNominaMongoRepository({ find: () => lean([]) } as never),
  );
  return { s, emitir, auditoria, consultas };
}
const dentro = <T>(f: () => Promise<T>) => TenantContext.run({ businessId: 'b1' } as any, f);

beforeEach(() => {
  consolidar.mockReset();
  consolidar.mockReturnValue({ ok: true, modelo: { trabajador: {} }, advertencias: ['aviso'], recorte: {} });
});

describe('NominaPeriodoService.preparar', () => {
  it('lista por trabajador de corridas CERRADAS, con bloqueos y advertencias, sin emitir', async () => {
    const { s, emitir } = armar([run('cerrada', [[E1, 'Ana'], [E2, 'Beto']]), run('borrador', [[E3, 'Carla']])]);
    consolidar.mockImplementation((e: any) =>
      e.empleado.id === E2.toString() ? { ok: false, bloqueos: ['falta EPS'] } : { ok: true, modelo: {}, advertencias: ['aviso'], recorte: {} },
    );
    const r = await dentro(() => s.preparar('2026-10', SEDE.toString(), owner));
    expect(r.trabajadores.map((t) => t.empleadoId)).toEqual([E1.toString(), E2.toString()].sort());
    const ana = r.trabajadores.find((t) => t.nombre === 'Ana')!;
    const beto = r.trabajadores.find((t) => t.nombre === 'Beto')!;
    expect(ana).toMatchObject({ ok: true, advertencias: ['aviso'], bloqueos: [] });
    expect(beto).toMatchObject({ ok: false, bloqueos: ['falta EPS'] });
    expect(emitir).not.toHaveBeenCalled();
  });

  it('pasa al consolidador el pago declarado en el cierre de cada corrida y el SMMLV del mes', async () => {
    const r1 = { ...run('cerrada', [[E1, 'Ana']]), pago: { medio: '47', fecha: '2026-10-31' } };
    const { s } = armar([r1]);
    await dentro(() => s.preparar('2026-10', SEDE.toString(), owner));
    const e = consolidar.mock.calls[0]![0] as any;
    expect(e.slips[0].pago).toEqual({ medio: '47', fecha: '2026-10-31' });
    expect(e.smmlv).toBeGreaterThan(0);
    consolidar.mockClear();
    const { s: s2 } = armar([run('cerrada', [[E1, 'Ana']])]);
    await dentro(() => s2.preparar('2026-10', SEDE.toString(), owner));
    expect((consolidar.mock.calls[0]![0] as any).slips[0].pago).toBeUndefined();
  });

  it('pasa la liquidación de retiro aprobada del mes con su pago', async () => {
    const liq = {
      _id: new Types.ObjectId(),
      employeeId: E1.toString(),
      estado: 'aprobada',
      fechaRetiro: '2026-10-20',
      pago: { medio: '10', fecha: '2026-10-20' },
      breakdown: { diasLiquidados: 200, diasPrima: 110, cesantias: 1, interesesCesantias: 2, prima: 3, vacaciones: 4, indemnizacion: 5, salariosPendientes: 0 },
    };
    const { s } = armar([run('cerrada', [[E1, 'Ana']])], [], [SEDE], [liq]);
    await dentro(() => s.preparar('2026-10', SEDE.toString(), owner));
    expect((consolidar.mock.calls[0]![0] as any).liquidacion).toMatchObject({
      fechaRetiro: '2026-10-20',
      diasPrima: 110,
      cesantias: 1,
      indemnizacion: 5,
      pago: { medio: '10', fecha: '2026-10-20' },
    });
  });

  it('pasa los pagos de prima y cesantías del mes; quien solo tiene el pago también aparece; otro NIT no cuenta', async () => {
    const fila = (employeeId: Types.ObjectId, sedeId: Types.ObjectId | undefined, tipo = 'prima') => ({
      _id: new Types.ObjectId(),
      employeeId: employeeId.toString(),
      sedeId,
      tipo,
      monto: 750_000,
      retencionFuente: 0,
      periodoDesde: '2026-07-01',
      periodoHasta: '2026-12-31',
      dias: 180,
      pago: { medio: '47', fecha: '2026-10-15' },
      estado: 'registrado',
    });
    const { s } = armar([run('cerrada', [[E1, 'Ana']])], [], [SEDE], [], [fila(E1, SEDE), fila(E2, undefined, 'cesantias'), fila(E3, OTRA_SEDE)]);
    const r = await dentro(() => s.preparar('2026-10', SEDE.toString(), owner));
    // E2 no tiene colilla, pero sí un pago (sede del expediente): aparece. E3 pagó en una sede de otro emisor: no.
    expect(r.trabajadores.map((t) => t.empleadoId)).toEqual([E1.toString(), E2.toString()].sort());
    const deE1 = consolidar.mock.calls.map((c) => c[0] as any).find((e) => e.empleado.id === E1.toString());
    expect(deE1.prestaciones).toHaveLength(1);
    expect(deE1.prestaciones[0]).toMatchObject({ tipo: 'prima', monto: 750_000, dias: 180, pago: { medio: '47', fecha: '2026-10-15' } });
    const deE2 = consolidar.mock.calls.map((c) => c[0] as any).find((e) => e.empleado.id === E2.toString());
    expect(deE2.slips).toEqual([]);
    expect(deE2.prestaciones[0]).toMatchObject({ tipo: 'cesantias' });
  });

  it('marca el documento existente del trabajador', async () => {
    const doc = { _id: new Types.ObjectId(), fullNumber: 'NE5', dianStatus: 'accepted', empleado: { docNumber: '111' } };
    const { s } = armar([run('cerrada', [[E1, 'Ana']])], [doc]);
    const r = await dentro(() => s.preparar('2026-10', SEDE.toString(), owner));
    expect(r.trabajadores[0]!.documentoExistente).toMatchObject({ fullNumber: 'NE5', dianStatus: 'accepted' });
  });

  it('sede ajena: 403; periodo mal formado: 400; sin sedeId: 400', async () => {
    const { s } = armar([]);
    await expect(dentro(() => s.preparar('2026-10', SEDE.toString(), soloOtra))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(dentro(() => s.preparar('2026-13', SEDE.toString(), owner))).rejects.toBeInstanceOf(BadRequestException);
    await expect(dentro(() => s.preparar('2026-10', '', owner))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('ignora corridas de sedes fuera del emisor', async () => {
    const { s } = armar([run('cerrada', [[E1, 'Ana']], OTRA_SEDE)]);
    const r = await dentro(() => s.preparar('2026-10', SEDE.toString(), owner));
    expect(r.trabajadores).toHaveLength(0);
  });
});

describe('NominaPeriodoService.emitir', () => {
  const corridas = () => [run('cerrada', [[E1, 'Ana'], [E2, 'Beto'], [E3, 'Carla']])];

  it('emite en lotes con cursor y reporta pendientes', async () => {
    const { s, emitir } = armar(corridas());
    const r1 = await dentro(() => s.emitir('2026-10', SEDE.toString(), owner, { limite: 2 }));
    expect(r1.resultados).toHaveLength(2);
    expect(r1.pendientes).toBe(1);
    expect(r1.siguienteCursor).toBeDefined();
    const r2 = await dentro(() => s.emitir('2026-10', SEDE.toString(), owner, { cursor: r1.siguienteCursor, limite: 2 }));
    expect(r2.resultados).toHaveLength(1);
    expect(r2.pendientes).toBe(0);
    expect(r2.siguienteCursor).toBeUndefined();
    expect(emitir).toHaveBeenCalledTimes(3);
  });

  it('acota el lote al máximo', async () => {
    const { s } = armar(corridas());
    const r = await dentro(() => s.emitir('2026-10', SEDE.toString(), owner, { limite: 999 }));
    expect(r.resultados.length).toBeLessThanOrEqual(LOTE_EMISION_MAX);
  });

  it('idempotente: un 102 ya aceptado se devuelve y no se vuelve a emitir', async () => {
    const doc = { _id: new Types.ObjectId(), fullNumber: 'NE9', dianStatus: 'accepted', empleado: { docNumber: '111' } };
    const { s, emitir } = armar([run('cerrada', [[E1, 'Ana']])], [doc]);
    const r = await dentro(() => s.emitir('2026-10', SEDE.toString(), owner));
    expect(r.resultados[0]).toMatchObject({ estado: 'existente', fullNumber: 'NE9' });
    expect(emitir).not.toHaveBeenCalled();
  });

  it('un trabajador bloqueado no se emite y los demás sí', async () => {
    const { s, emitir } = armar(corridas());
    consolidar.mockImplementation((e: any) =>
      e.empleado.id === E2.toString() ? { ok: false, bloqueos: ['borrador'] } : { ok: true, modelo: {}, advertencias: [], recorte: {} },
    );
    const r = await dentro(() => s.emitir('2026-10', SEDE.toString(), owner));
    expect(r.resultados.filter((x) => x.estado === 'bloqueado')).toHaveLength(1);
    expect(emitir).toHaveBeenCalledTimes(2);
  });

  it('un error de un trabajador no tumba el lote', async () => {
    const { s, emitir } = armar(corridas());
    emitir.mockRejectedValueOnce(new ConflictException('ajuste en curso'));
    const r = await dentro(() => s.emitir('2026-10', SEDE.toString(), owner));
    expect(r.resultados.filter((x) => x.estado === 'error')).toHaveLength(1);
    expect(r.resultados).toHaveLength(3);
  });

  it('sede ajena: 403 y no emite', async () => {
    const { s, emitir } = armar(corridas());
    await expect(dentro(() => s.emitir('2026-10', SEDE.toString(), soloOtra))).rejects.toBeInstanceOf(ForbiddenException);
    expect(emitir).not.toHaveBeenCalled();
  });
});

describe('NominaPeriodoService.listar', () => {
  it('no expone el documento completo del trabajador ni datos sensibles', async () => {
    const doc = {
      _id: new Types.ObjectId(), fullNumber: 'NE1', tipoXml: '102', periodo: '2026-10', dianStatus: 'accepted',
      issueDate: '2026-10-31', vigente: true, empleado: { name: 'Ana', docNumber: '1017123456' }, cune: 'SECRETO', xmlPath: 'p',
    };
    const { s } = armar([], [doc]);
    const r = await dentro(() => s.listar('2026-10', SEDE.toString(), owner));
    expect(r[0]!.empleado.documento).toBe('••••3456');
    expect(JSON.stringify(r)).not.toContain('SECRETO');
    expect(JSON.stringify(r)).not.toContain('1017123456');
    expect(r[0]!.enCola).toBeUndefined();
  });

  it('en vuelo o firmado sin salir: enCola con el aviso de reenvío automático (la nómina no tiene contingencia)', async () => {
    const base = { tipoXml: '102', periodo: '2026-10', issueDate: '2026-10-31', vigente: true, empleado: { name: 'Ana', docNumber: '1017123456' } };
    const docs = [
      { ...base, _id: new Types.ObjectId(), fullNumber: 'NE1', dianStatus: 'sent', xmlPath: 'p' },
      { ...base, _id: new Types.ObjectId(), fullNumber: 'NE2', dianStatus: 'signed', xmlPath: 'p' },
      { ...base, _id: new Types.ObjectId(), fullNumber: 'NE3', dianStatus: 'rejected', xmlPath: 'p' },
      { ...base, _id: new Types.ObjectId(), fullNumber: 'NE4', dianStatus: 'draft' },
    ];
    const { s } = armar([], docs);
    const r = await dentro(() => s.listar('2026-10', SEDE.toString(), owner));
    expect(r.map((d) => d.enCola ?? false)).toEqual([true, true, false, false]);
    expect(r[0]!.estadoResumen).toMatch(/En cola.*se reenviará automáticamente/i);
    expect(r[2]!.estadoResumen).toBeUndefined();
  });

  it('sede ajena: 403', async () => {
    const { s } = armar([]);
    await expect(dentro(() => s.listar('2026-10', SEDE.toString(), soloOtra))).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('NominaPeriodoService.ajustar', () => {
  const cabeza = (extra: object = {}) => ({
    _id: new Types.ObjectId(), sedeId: SEDE, periodo: '2026-10', fullNumber: 'NE1', cune: 'cune1', issueDate: '2026-10-31',
    dianStatus: 'accepted', vigente: true, tipoXml: '102', emisor: { nitNorm: '900123456' }, empleado: { docNumber: '111' }, ...extra,
  });

  it('eliminar emite un 103 tipo 2 contra el último aceptado', async () => {
    const d = cabeza();
    const { s, emitir } = armar([run('cerrada', [[E1, 'Ana']])], [d]);
    await dentro(() => s.ajustar(String(d._id), 'eliminar', owner));
    expect(emitir.mock.calls[0]![0]).toMatchObject({ tipoNota: 2, predecesor: { numero: 'NE1', cune: 'cune1' } });
    expect(consolidar).not.toHaveBeenCalled();
  });

  it('reemplazar recalcula desde las corridas actuales y emite un 103 tipo 1', async () => {
    const d = cabeza();
    const { s, emitir } = armar([run('cerrada', [[E1, 'Ana']])], [d]);
    consolidar.mockReturnValue({ ok: true, modelo: { nuevo: true, trabajador: { numeroDocumento: '111' } }, advertencias: [], recorte: {} });
    await dentro(() => s.ajustar(String(d._id), 'reemplazar', owner));
    expect(consolidar).toHaveBeenCalledTimes(1);
    expect(emitir.mock.calls[0]![0]).toMatchObject({ tipoNota: 1, documento: { nuevo: true } });
  });

  it('reemplazar con bloqueos del consolidador: 409 y no emite', async () => {
    const d = cabeza();
    const { s, emitir } = armar([run('cerrada', [[E1, 'Ana']])], [d]);
    consolidar.mockReturnValue({ ok: false, bloqueos: ['corrida en borrador'] });
    await expect(dentro(() => s.ajustar(String(d._id), 'reemplazar', owner))).rejects.toBeInstanceOf(ConflictException);
    expect(emitir).not.toHaveBeenCalled();
  });

  it('documento de otra sede: 403; inexistente: 404', async () => {
    const d = cabeza({ sedeId: OTRA_SEDE });
    const { s, emitir } = armar([], [d]);
    await expect(dentro(() => s.ajustar(String(d._id), 'eliminar', { ...owner, role: 'cashier', sedeIds: [SEDE.toString()] } as unknown as JwtUser))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(dentro(() => s.ajustar(new Types.ObjectId().toString(), 'eliminar', owner))).rejects.toThrow(/no encontrado/);
    expect(emitir).not.toHaveBeenCalled();
  });
});

describe('dos NIT y alcance del usuario', () => {
  it('a consolidar solo llegan colillas de sedes del emisor; el borrador de otro NIT no bloquea', async () => {
    const { s } = armar([run('cerrada', [[E1, 'Ana']]), run('borrador', [[E1, 'Ana']], OTRA_SEDE)]);
    await dentro(() => s.preparar('2026-10', SEDE.toString(), owner));
    const entrada = consolidar.mock.calls[0]![0] as any;
    expect(entrada.slips).toHaveLength(1);
    expect(entrada.slips[0].estado).toBe('cerrada');
    expect(entrada.slips[0].sedeId).toBe(SEDE.toString());
  });

  it('usuario limitado: bloquea al trabajador con liquidación en otra sede del NIT', async () => {
    const limitado = { ...owner, role: 'cashier', sedeIds: [SEDE.toString()] } as unknown as JwtUser;
    const { s, emitir } = armar([run('cerrada', [[E1, 'Ana']]), run('cerrada', [[E1, 'Ana']], SEDE2)], [], [SEDE, SEDE2]);
    const p = await dentro(() => s.preparar('2026-10', SEDE.toString(), limitado));
    expect(p.trabajadores[0]).toMatchObject({ ok: false });
    expect(p.trabajadores[0]!.bloqueos[0]).toMatch(/sedes que no puedes ver/);
    const e = await dentro(() => s.emitir('2026-10', SEDE.toString(), limitado));
    expect(e.resultados[0]!.estado).toBe('bloqueado');
    expect(emitir).not.toHaveBeenCalled();
    expect(consolidar).not.toHaveBeenCalled();
  });

  it('quien ve todas las sedes del NIT sí emite al trabajador multi-sede', async () => {
    const { s, emitir } = armar([run('cerrada', [[E1, 'Ana']]), run('cerrada', [[E1, 'Ana']], SEDE2)], [], [SEDE, SEDE2]);
    await dentro(() => s.emitir('2026-10', SEDE.toString(), owner));
    expect(emitir).toHaveBeenCalledTimes(1);
    expect(((consolidar.mock.calls[0]![0] as any).slips as unknown[]).length).toBe(2);
  });
});

describe('lotes, existentes y auditoría', () => {
  it('presupuesto global: pasado el tope no empieza otro y devuelve el cursor', async () => {
    const { s, emitir } = armar([run('cerrada', [[E1, 'Ana'], [E2, 'Beto'], [E3, 'Carla']])]);
    const r = await dentro(() => s.emitir('2026-10', SEDE.toString(), owner, { presupuestoMs: 0 }));
    expect(emitir).toHaveBeenCalledTimes(1);
    expect(r.pendientes).toBe(2);
    expect(r.siguienteCursor).toBe(r.resultados[0]!.empleadoId);
  });

  it('LOTE_EMISION_MAX es 3', () => {
    expect(LOTE_EMISION_MAX).toBe(3);
  });

  it('existentes normaliza el documento como lo guarda el 102 y se limita a las sedes del emisor', async () => {
    const e = { id: E1.toString(), _id: E1.toString(), docNumber: '1.017-123', firstName: 'N', lastName: 'A', sedeId: SEDE.toString() };
    const doc = { _id: new Types.ObjectId(), fullNumber: 'NE3', dianStatus: 'accepted', empleado: { docNumber: '1017123' } };
    const { s, consultas, emitir } = armar([run('cerrada', [[E1, 'Ana']])], [doc]);
    (s as any).empleados = { list: async () => [e] };
    const r = await dentro(() => s.emitir('2026-10', SEDE.toString(), owner));
    expect(r.resultados[0]).toMatchObject({ estado: 'existente', fullNumber: 'NE3' });
    expect(emitir).not.toHaveBeenCalled();
    const f = consultas.find((c) => c['empleado.docNumber']);
    expect(f['empleado.docNumber']).toEqual({ $in: ['1017123'] });
    expect(f.sedeId.$in.map(String)).toEqual([SEDE.toString()]);
  });

  it('el listado deja fila de auditoría', async () => {
    const { s, auditoria } = armar([], []);
    await dentro(() => s.listar('2026-10', SEDE.toString(), owner));
    expect(auditoria[0]).toMatchObject({ action: 'einvoicing.nomina.periodo.listada', method: 'GET' });
  });

  const docBase = () => ({
    _id: new Types.ObjectId(), sedeId: SEDE, periodo: '2026-10', fullNumber: 'NE1', cune: 'c', issueDate: '2026-10-31',
    dianStatus: 'accepted', vigente: true, tipoXml: '102', emisor: { nitNorm: '900123456' }, empleado: { docNumber: '111' },
  });

  it('reemplazar: si cambió el documento del trabajador, 409 y no emite', async () => {
    const d = docBase();
    const { s, emitir } = armar([run('cerrada', [[E1, 'Ana']])], [d]);
    consolidar.mockReturnValue({ ok: true, modelo: { trabajador: { numeroDocumento: '999' } }, advertencias: [], recorte: {} });
    await expect(dentro(() => s.ajustar(String(d._id), 'reemplazar', owner))).rejects.toThrow(/identidad del trabajador/);
    expect(emitir).not.toHaveBeenCalled();
  });

  it('reemplazar: sin corrida sugiere Eliminar', async () => {
    const d = docBase();
    const { s } = armar([run('cerrada', [[E1, 'Ana']])], [d]);
    consolidar.mockReturnValue({ ok: false, bloqueos: ['sin corrida cerrada.'] });
    await expect(dentro(() => s.ajustar(String(d._id), 'reemplazar', owner))).rejects.toThrow(/usa Eliminar/);
  });
});
