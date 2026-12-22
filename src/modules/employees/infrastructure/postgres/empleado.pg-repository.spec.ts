import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { EmpleadoDuplicadoError } from '../../domain/empleado';
import { condicionNominables, EmpleadoPgRepository } from './empleado.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

describe('EmpleadoPgRepository', () => {
  let base: BasePrueba;
  let repo: EmpleadoPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new EmpleadoPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const emp = (n: string, extra: Record<string, unknown> = {}) => ({
    firstName: 'Ana',
    lastName: 'Perez',
    docNumber: n,
    salary: 2_000_000,
    ...extra,
  });

  it('crear guarda referencias como cadena, aplica los defaults de Mongoose y devuelve id y _id', async () => {
    const cargo = nuevoId();
    const sede = nuevoId();
    const e = await enA(() =>
      repo.crear(emp('1', { positionId: cargo, sedeId: sede, positionName: 'Cajero', firstName: '  Ana  ' })),
    );
    expect(e.id).toMatch(/^[0-9a-f]{24}$/);
    expect(e._id).toBe(e.id);
    expect(e.positionId).toBe(cargo);
    expect(e.sedeId).toBe(sede);
    expect(e.firstName).toBe('Ana');
    expect(e).toMatchObject({ docType: 'CC', contractType: 'indefinido', status: 'activo', documents: [] });
    expect('phone' in e).toBe(false);
    expect(e.createdAt).toBeInstanceOf(Date);
  });

  it('actualizar: null quita el campo, undefined no lo toca y los textos vacíos salen como cadena vacía', async () => {
    const sede = nuevoId();
    const e = await enA(() => repo.crear(emp('1', { phone: '1', positionId: nuevoId(), positionName: 'X', notes: 'n' })));
    const r = await enA(() =>
      repo.actualizar(e.id, { phone: null, salary: undefined, positionId: null, positionName: null, sedeId: sede, notes: '' }),
    );
    expect('phone' in r!).toBe(false);
    expect(r!.salary).toBe(2_000_000);
    expect('positionId' in r!).toBe(false);
    expect(r!.sedeId).toBe(sede);
    expect(r!.notes).toBe('');
  });

  it('documents (checklist legal) se guarda entero con el estado pendiente por defecto', async () => {
    const e = await enA(() => repo.crear(emp('1', { documents: [{ type: ' Contrato ', number: '9' } as never] })));
    expect(e.documents).toEqual([{ type: 'Contrato', number: '9', status: 'pendiente' }]);
  });

  it('un id inválido o inexistente da null sin consultar', async () => {
    await enA(async () => {
      expect(await repo.buscarPorId('no-es-id')).toBeNull();
      expect(await repo.actualizar('no-es-id', { phone: '1' })).toBeNull();
      expect(await repo.actualizar(nuevoId(), { phone: '1' })).toBeNull();
      expect(await repo.buscarPorId(nuevoId())).toBeNull();
      await repo.eliminar('no-es-id');
    });
  });

  it('el documento repetido se traduce al error de dominio con el documento, al crear y al actualizar', async () => {
    await enA(async () => {
      await repo.crear(emp('77', { docType: 'CE' }));
      await expect(repo.crear(emp('77', { docType: 'CE' }))).rejects.toMatchObject({
        constructor: EmpleadoDuplicadoError,
        docType: 'CE',
        docNumber: '77',
      });
      // Otro tipo de documento con el mismo número no choca.
      await repo.crear(emp('77', { docType: 'CC' }));
      const otro = await repo.crear(emp('88'));
      await expect(repo.actualizar(otro.id, { docNumber: '77' })).rejects.toMatchObject({
        constructor: EmpleadoDuplicadoError,
        docType: 'CC',
        docNumber: '77',
      });
    });
  });

  it('un documento en blanco o un salario negativo se rechazan como en Mongoose', async () => {
    await enA(async () => {
      await expect(repo.crear(emp(''))).rejects.toBeInstanceOf(Error);
      await expect(repo.crear(emp('5', { salary: -1 }))).rejects.toBeInstanceOf(Error);
    });
  });

  it('listar va por apellido y nombre y filtra por sedes; sin alcance trae todo y con alcance vacío, nada', async () => {
    const s1 = nuevoId();
    const s2 = nuevoId();
    await enA(async () => {
      await repo.crear(emp('1', { firstName: 'Zoe', lastName: 'Alvarez', sedeId: s1 }));
      await repo.crear(emp('2', { firstName: 'Ana', lastName: 'Alvarez', sedeId: s2 }));
      await repo.crear(emp('3', { firstName: 'Bea', lastName: 'Zapata' }));
      expect((await repo.listar(null)).map((e) => e.docNumber)).toEqual(['2', '1', '3']);
      expect((await repo.listar([s1])).map((e) => e.docNumber)).toEqual(['1']);
      expect(await repo.listar([])).toEqual([]);
    });
  });

  it('buscarPorIds ignora los inválidos; listarIdsDeSedes devuelve cadenas', async () => {
    const s1 = nuevoId();
    await enA(async () => {
      const a = await repo.crear(emp('1', { sedeId: s1 }));
      await repo.crear(emp('2'));
      expect((await repo.buscarPorIds([a.id, 'basura'])).map((e) => e.id)).toEqual([a.id]);
      expect(await repo.buscarPorIds(['basura'])).toEqual([]);
      expect(await repo.listarIdsDeSedes([s1])).toEqual([a.id]);
      expect(await repo.listarIdsDeSedes([])).toEqual([]);
    });
  });

  it('listarActivosResumen y listarActivosDeSede solo traen activos y ordenan como Mongo', async () => {
    const s1 = nuevoId();
    await enA(async () => {
      await repo.crear(emp('1', { firstName: 'Zoe', lastName: 'A', sedeId: s1 }));
      await repo.crear(emp('2', { firstName: 'Ana', lastName: 'B', sedeId: s1 }));
      await repo.crear(emp('3', { firstName: 'Beto', lastName: 'C', status: 'inactivo', sedeId: s1 }));
      const res = await repo.listarActivosResumen();
      expect(res.map((r) => r.firstName)).toEqual(['Ana', 'Zoe']);
      expect(Object.keys(res[0]!).sort()).toEqual(['_id', 'docNumber', 'firstName', 'lastName']);
      expect((await repo.listarActivosDeSede(s1)).map((e) => e.docNumber)).toEqual(['1', '2']);
    });
  });

  it('marcarRetiro deja la fecha y el estado retirado', async () => {
    await enA(async () => {
      const e = await repo.crear(emp('1'));
      await repo.marcarRetiro(e.id, '2026-10-20');
      expect(await repo.buscarPorId(e.id)).toMatchObject({ status: 'retirado', terminationDate: '2026-10-20' });
    });
  });

  describe('listarNominables: el retirado del mes entra en la corrida', () => {
    const oct = { desde: '2026-10-01', hasta: '2026-10-31' };
    const nov = { desde: '2026-11-01', hasta: '2026-11-30' };
    const siembra = async () => {
      await repo.crear(emp('1', { status: 'retirado', terminationDate: '2026-10-20' }));
      await repo.crear(emp('2', { status: 'activo', terminationDate: '2026-10-20' }));
      await repo.crear(emp('3', { status: 'activo' }));
      await repo.crear(emp('4', { status: 'activo', terminationDate: '2026-12-15' }));
      await repo.crear(emp('5', { status: 'activo', salary: undefined }));
      await repo.crear(emp('6', { status: 'inactivo' }));
    };

    it('el retirado de octubre (aunque siga «activo» por error) no entra en noviembre', async () => {
      await enA(async () => {
        await siembra();
        expect((await repo.listarNominables(oct)).map((e) => e.docNumber).sort()).toEqual(['1', '2', '3', '4']);
        expect((await repo.listarNominables(nov)).map((e) => e.docNumber).sort()).toEqual(['3', '4']);
      });
    });

    it('limita a una sede', async () => {
      const sede = nuevoId();
      await enA(async () => {
        await repo.crear(emp('1', { sedeId: sede }));
        await repo.crear(emp('2'));
        expect((await repo.listarNominables(oct, sede)).map((e) => e.docNumber)).toEqual(['1']);
        expect(await repo.listarNominables(oct)).toHaveLength(2);
      });
    });

    it('exporta la condición para reutilizarla', () => {
      expect(condicionNominables(oct)).toBeDefined();
    });
  });

  it('aislamiento: la empresa B no ve, no actualiza ni borra los empleados de A, y puede repetir su documento', async () => {
    const a = await enA(() => repo.crear(emp('1')));
    await enB(async () => {
      expect(await repo.listar(null)).toEqual([]);
      expect(await repo.buscarPorId(a.id)).toBeNull();
      expect(await repo.buscarPorIds([a.id])).toEqual([]);
      expect(await repo.actualizar(a.id, { phone: '9' })).toBeNull();
      await repo.eliminar(a.id);
      await repo.marcarRetiro(a.id, '2026-10-20');
      await repo.crear(emp('1'));
    });
    expect(await enA(() => repo.buscarPorId(a.id))).toMatchObject({ status: 'activo' });
    expect(await enA(() => repo.listar(null))).toHaveLength(1);
  });
});
