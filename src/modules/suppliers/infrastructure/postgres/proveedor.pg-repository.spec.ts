import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { ProveedorDuplicadoError, type NuevoProveedor } from '../../domain/supplier';
import { ProveedorPgRepository } from './proveedor.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

describe('ProveedorPgRepository', () => {
  let base: BasePrueba;
  let repo: ProveedorPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new ProveedorPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nuevo = (name: string, docNumber: string, extra: Partial<NuevoProveedor> = {}): NuevoProveedor => ({
    name,
    docNumber,
    ...extra,
  });

  it('listar: activos o todos, por nombre, con alias _id', async () => {
    await enA(async () => {
      await repo.crear(nuevo('Zeta', '1'));
      await repo.crear(nuevo('Alfa', '2'));
      await repo.crear(nuevo('Inactivo', '3', { active: false }));
      const activos = await repo.listar(true);
      expect(activos.map((p) => p.name)).toEqual(['Alfa', 'Zeta']);
      expect(activos[0]!._id).toBe(activos[0]!.id);
      expect((await repo.listar(false)).map((p) => p.name)).toEqual(['Alfa', 'Inactivo', 'Zeta']);
    });
  });

  it('listar con el mismo nombre desempata por orden de creación', async () => {
    await enA(async () => {
      const a = await repo.crear(nuevo('Igual', '1'));
      const b = await repo.crear(nuevo('Igual', '2'));
      expect((await repo.listar(false)).map((p) => p.id)).toEqual([a.id, b.id]);
    });
  });

  it('listarPorTipoDocumento trae solo ese tipo', async () => {
    await enA(async () => {
      await repo.crear(nuevo('Nit1', '1', { docType: 'NIT' }));
      await repo.crear(nuevo('Cc1', '1', { docType: 'CC' }));
      await repo.crear(nuevo('Nit2', '2', { docType: 'NIT' }));
      expect((await repo.listarPorTipoDocumento('NIT')).map((p) => p.name)).toEqual(['Nit1', 'Nit2']);
      expect((await repo.listarPorTipoDocumento('CE'))).toEqual([]);
    });
  });

  it('crear: defaults de Mongoose, recorte y sin campos vacíos; el texto vacío se conserva', async () => {
    const p = await enA(() => repo.crear(nuevo('  Carnes SAS ', '900', { notes: '' })));
    expect(p).toMatchObject({ name: 'Carnes SAS', docType: 'NIT', docNumber: '900', active: true, notes: '' });
    expect(p._id).toBe(p.id);
    for (const k of ['phone', 'email', 'contactName', 'address', 'city', 'category', 'businessId', 'seq']) {
      expect(p).not.toHaveProperty(k);
    }
  });

  it('crear traduce el duplicado a ProveedorDuplicadoError; otra empresa o tipo sí cabe', async () => {
    await enA(() => repo.crear(nuevo('A', '1')));
    await expect(enA(() => repo.crear(nuevo('Otro', '1')))).rejects.toBeInstanceOf(ProveedorDuplicadoError);
    await expect(enA(() => repo.crear(nuevo('Cc', '1', { docType: 'CC' })))).resolves.toBeTruthy();
    await expect(enB(() => repo.crear(nuevo('De B', '1')))).resolves.toBeTruthy();
  });

  it('actualizar: aplica lo presente, null quita el campo, undefined no toca, y traduce el duplicado', async () => {
    await enA(async () => {
      const p = await repo.crear(nuevo('A', '1', { phone: '300', email: 'a@x.co' }));
      const otro = await repo.crear(nuevo('B', '2'));
      const r = await repo.actualizar(p.id, { name: 'C', phone: null, email: undefined, notes: '' });
      expect(r!.name).toBe('C');
      expect('phone' in r!).toBe(false);
      expect(r!.email).toBe('a@x.co');
      expect(r!.notes).toBe('');
      await expect(repo.actualizar(p.id, { docNumber: '2' })).rejects.toBeInstanceOf(ProveedorDuplicadoError);
      // Sin cambios: el proveedor tal cual; inexistente: null.
      expect(await repo.actualizar(otro.id, {})).toEqual(otro);
      expect(await repo.actualizar(nuevoId(), { name: 'X' })).toBeNull();
    });
  });

  it('un id inválido no consulta', async () => {
    await enA(async () => {
      expect(await repo.buscarPorId('x')).toBeNull();
      expect(await repo.actualizar('x', { active: false })).toBeNull();
    });
  });

  it('aislamiento: la empresa B no ve ni modifica los proveedores de A', async () => {
    const p = await enA(() => repo.crear(nuevo('De A', '1')));
    await enB(() => repo.crear(nuevo('De B', '2')));
    expect((await enB(() => repo.listar(false))).map((x) => x.name)).toEqual(['De B']);
    expect(await enB(() => repo.listarPorTipoDocumento('NIT'))).toHaveLength(1);
    expect(await enB(() => repo.buscarPorId(p.id))).toBeNull();
    expect(await enB(() => repo.actualizar(p.id, { name: 'Robado' }))).toBeNull();
    expect((await enA(() => repo.buscarPorId(p.id)))!.name).toBe('De A');
  });
});
