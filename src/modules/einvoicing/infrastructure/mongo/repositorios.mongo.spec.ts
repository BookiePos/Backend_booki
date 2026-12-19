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

import { DocumentoElectronicoMongoRepository } from './documento-electronico.mongo-repository';
import { DocumentoNominaMongoRepository } from './documento-nomina.mongo-repository';
import { HabilitacionFacturaMongoRepository, HabilitacionNominaMongoRepository } from './habilitacion.mongo-repository';
import { SedeMongoRepository } from '../../../sedes/infrastructure/mongo/sede.mongo-repository';

/**
 * Con Mongoose 9 los `@Prop({ type: Types.ObjectId })` de estos esquemas quedan
 * Mixed y NO convierten cadenas. Antes de los repositorios los servicios
 * guardaban y filtraban con ObjectId (en `origin/main`); estas pruebas fijan que
 * los repositorios siguen haciéndolo con las referencias que ahora les llegan
 * como cadena. Si no, lo guardado dejaría de coincidir con los filtros y con
 * los documentos que ya hay en producción.
 */
const id = () => new Types.ObjectId();
const consulta = <T>(valor: T) => {
  const c: any = { exec: () => Promise.resolve(valor) };
  for (const m of ['select', 'sort', 'limit', 'lean']) c[m] = vi.fn(() => c);
  return c;
};
const esOid = (v: unknown, esperado: Types.ObjectId) => v instanceof Types.ObjectId && v.equals(esperado);
const modelo = () => ({
  create: vi.fn(async (d: Record<string, unknown>) => ({ ...d, _id: id() })),
  find: vi.fn(() => consulta([])),
  findOne: vi.fn(() => consulta(null)),
  updateOne: vi.fn(() => consulta({ matchedCount: 1, modifiedCount: 1 })),
  updateMany: vi.fn(() => consulta({ modifiedCount: 0 })),
});
const filtro = (fn: { mock: { calls: unknown[][] } }, n = 0) => fn.mock.calls[n]![0] as Record<string, any>;

describe('DocumentoElectronicoMongoRepository · tipos de las referencias Mixed', () => {
  it('crear guarda venta, venta fiscal, sede, referido, nota de venta y asignaciones como ObjectId', async () => {
    const m = modelo();
    const [venta, sede, ref, refAsig, ventaAsig] = [id(), id(), id(), id(), id()];
    const r = await new DocumentoElectronicoMongoRepository(m as never).crear({
      saleId: venta.toString(),
      ventaFiscal: venta.toString(),
      sedeId: sede.toString(),
      referenceId: ref.toString(),
      notaDeVenta: venta.toString(),
      asignaciones: [{ referenceId: refAsig.toString(), saleId: ventaAsig.toString(), monto: 1 }],
      type: 'invoice',
    });
    const g = filtro(m.create);
    expect(esOid(g.saleId, venta)).toBe(true);
    expect(esOid(g.ventaFiscal, venta)).toBe(true);
    expect(esOid(g.sedeId, sede)).toBe(true);
    expect(esOid(g.referenceId, ref)).toBe(true);
    expect(esOid(g.notaDeVenta, venta)).toBe(true);
    expect(esOid(g.asignaciones[0].referenceId, refAsig)).toBe(true);
    expect(esOid(g.asignaciones[0].saleId, ventaAsig)).toBe(true);
    // Lo que devuelve es plano: las referencias como cadena y con `id`.
    expect(r.saleId).toBe(venta.toString());
    expect(typeof r.id).toBe('string');
  });

  it('busca por venta, venta fiscal, sede y referido con ObjectId', async () => {
    const m = modelo();
    const repo = new DocumentoElectronicoMongoRepository(m as never);
    const [venta, sede, doc] = [id(), id(), id()];
    await repo.buscarDeVenta(venta.toString(), 'invoice');
    await repo.buscarVigenteDeVenta(venta.toString());
    await repo.listarDeSede(sede.toString(), 10);
    await repo.notasCreditoVivasDe(doc.toString());
    await repo.facturasDelAdquiriente({ sedeId: sede.toString(), docNumbers: ['1'], desde: '2026-01-01', hasta: '2026-12-31' });
    expect(esOid(filtro(m.findOne, 0).saleId, venta)).toBe(true);
    expect(esOid(filtro(m.findOne, 1).ventaFiscal, venta)).toBe(true);
    expect(esOid(filtro(m.find, 0).sedeId, sede)).toBe(true);
    const [porRef, porAsig] = filtro(m.find, 1).$or;
    expect(esOid(porRef.referenceId, doc)).toBe(true);
    expect(esOid(porAsig['asignaciones.referenceId'], doc)).toBe(true);
    expect(esOid(filtro(m.find, 2).sedeId, sede)).toBe(true);
  });

  it('notasRechazadasDe filtra el referido como ObjectId', async () => {
    const m = modelo();
    const doc = id();
    await new DocumentoElectronicoMongoRepository(m as never).notasRechazadasDe([doc.toString()], 5);
    expect(esOid(filtro(m.find).referenceId.$in[0], doc)).toBe(true);
  });

  it('referenciasDeNotasNoAceptadas filtra con cadenas, como lo hacía el servicio (también en main)', async () => {
    const m = modelo();
    const doc = id().toString();
    await new DocumentoElectronicoMongoRepository(m as never).referenciasDeNotasNoAceptadas([doc]);
    expect(filtro(m.find).referenceId.$in).toEqual([doc]);
  });
});

describe('DocumentoNominaMongoRepository · tipos de las referencias Mixed', () => {
  it('crear guarda sede, empleado, predecesor y raíz como ObjectId', async () => {
    const m = modelo();
    const [sede, emp, pred, raiz] = [id(), id(), id(), id()];
    await new DocumentoNominaMongoRepository(m as never).crear({
      sedeId: sede.toString(),
      empleado: { employeeId: emp.toString(), docNumber: '1' },
      predecesor: { documentId: pred.toString(), cune: 'c' },
      raizId: raiz.toString(),
    });
    const g = filtro(m.create);
    expect(esOid(g.sedeId, sede)).toBe(true);
    expect(esOid(g.empleado.employeeId, emp)).toBe(true);
    expect(g.empleado.docNumber).toBe('1');
    expect(esOid(g.predecesor.documentId, pred)).toBe(true);
    expect(esOid(g.raizId, raiz)).toBe(true);
  });

  it('filtra y vincula el empleado, la raíz y las sedes con ObjectId', async () => {
    const m = modelo();
    const repo = new DocumentoNominaMongoRepository(m as never);
    const [emp, raiz, sede, doc] = [id(), id(), id(), id()];
    await repo.aceptadosDeEmpleado(emp.toString(), '900', '2026-10');
    await repo.hayAceptadoVigente(emp.toString(), '2026-10');
    await repo.cerrarCadena(raiz.toString());
    await repo.listarDelPeriodo('900', '2026-10', [sede.toString()]);
    await repo.vincularEmpleado(doc.toString(), emp.toString());
    expect(esOid(filtro(m.find, 0)['empleado.employeeId'], emp)).toBe(true);
    expect(esOid(filtro(m.findOne, 0)['empleado.employeeId'], emp)).toBe(true);
    const [porId, porRaiz] = filtro(m.updateMany).$or;
    expect(esOid(porId._id, raiz)).toBe(true);
    expect(esOid(porRaiz.raizId, raiz)).toBe(true);
    expect(esOid(filtro(m.find, 1).sedeId.$in[0], sede)).toBe(true);
    const [f, u] = m.updateOne.mock.calls[0] as unknown as [Record<string, unknown>, { $set: Record<string, unknown> }];
    expect(f['empleado.employeeId']).toBeNull();
    expect(esOid(u.$set['empleado.employeeId'], emp)).toBe(true);
  });

  it('aceptadosDeEmpleado con un id que no es ObjectId no consulta', async () => {
    const m = modelo();
    expect(await new DocumentoNominaMongoRepository(m as never).aceptadosDeEmpleado('e1', '900', '2026-10')).toEqual([]);
    expect(m.find).not.toHaveBeenCalled();
  });
});

describe('Habilitaciones · emisor y sede como ObjectId', () => {
  for (const [nombre, Clase] of [
    ['factura', HabilitacionFacturaMongoRepository],
    ['nómina', HabilitacionNominaMongoRepository],
  ] as const) {
    it(`${nombre}: crea y busca con ObjectId`, async () => {
      const m = modelo();
      const repo = new Clase(m as never);
      const [emisor, sede] = [id(), id()];
      await repo.crear({ emisorId: emisor.toString(), sedeId: sede.toString(), clase: 'fe', conjunto: {} as never });
      await repo.buscar(emisor.toString(), 'fe');
      const g = filtro(m.create);
      expect(esOid(g.emisorId, emisor)).toBe(true);
      expect(esOid(g.sedeId, sede)).toBe(true);
      expect(esOid(filtro(m.findOne).emisorId, emisor)).toBe(true);
    });
  }
});

describe('SedeMongoRepository · emisor de la sede', () => {
  it('idsDelEmisor filtra con ObjectId y enlazarEmisor lo guarda como ObjectId', async () => {
    const sede = id();
    const m = { ...modelo(), find: vi.fn(() => consulta([{ _id: sede }])) };
    const repo = new SedeMongoRepository(m as never);
    const emisor = id();
    expect(await repo.idsDelEmisor(emisor.toString())).toEqual([sede.toString()]);
    expect(esOid(filtro(m.find).emisorId, emisor)).toBe(true);
    await repo.enlazarEmisor(sede.toString(), emisor.toString());
    const [, u] = m.updateOne.mock.calls[0] as unknown as [unknown, { $set: Record<string, unknown> }];
    expect(esOid(u.$set.emisorId, emisor)).toBe(true);
  });
});
