import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { SolicitudEdicionPgRepository } from './solicitud-edicion.pg-repository';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

describe('SolicitudEdicionPgRepository', () => {
  let base: BasePrueba;
  let repo: SolicitudEdicionPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new SolicitudEdicionPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const sede = nuevoId();
  const nueva = (extra: Record<string, unknown> = {}) => ({
    sedeId: sede,
    employeeId: 'e1',
    employeeName: 'Ana',
    workDate: '2026-09-10',
    reason: 'olvidé marcar',
    status: 'pending' as const,
    ...extra,
  });

  it('crear guarda la sede como cadena y la devuelve con id y _id', async () => {
    const r = await enA(() => repo.crear(nueva({ proposedCheckIn: '08:00' })));
    expect(r).toMatchObject({ sedeId: sede, status: 'pending', proposedCheckIn: '08:00' });
    expect(r._id).toBe(r.id);
    expect('resolvedByEmail' in r).toBe(false);
  });

  it('buscarPendiente solo ve las pendientes de esa sede, empleado y día', async () => {
    await enA(async () => {
      const p = await repo.crear(nueva());
      await repo.crear(nueva({ status: 'approved' }));
      await repo.crear(nueva({ workDate: '2026-09-11' }));
      expect((await repo.buscarPendiente(sede, 'e1', '2026-09-10'))!.id).toBe(p.id);
      expect(await repo.buscarPendiente(sede, 'e2', '2026-09-10')).toBeNull();
      expect(await repo.buscarPendiente(nuevoId(), 'e1', '2026-09-10')).toBeNull();
    });
  });

  it('listar trae la más reciente primero y filtra por sede, alcance y estado', async () => {
    await enA(async () => {
      const s2 = nuevoId();
      const a = await repo.crear(nueva());
      const b = await repo.crear(nueva({ status: 'approved' }));
      const c = await repo.crear(nueva({ sedeId: s2 }));
      expect((await repo.listar({})).map((s) => s.id)).toEqual([c.id, b.id, a.id]);
      expect((await repo.listar({ sedeId: sede, status: 'pending' })).map((s) => s.id)).toEqual([a.id]);
      expect((await repo.listar({ sedeIds: [s2] })).map((s) => s.id)).toEqual([c.id]);
      expect(await repo.listar({ sedeIds: [] })).toEqual([]);
      expect(await repo.listar({ sedeIds: null })).toHaveLength(3);
    });
  });

  it('resolver asigna el estado y quien lo resolvió; un id inválido o inexistente da null', async () => {
    await enA(async () => {
      const s = await repo.crear(nueva());
      const r = await repo.resolver(s.id, { status: 'approved', resolvedByEmail: 'a@b.co' });
      expect(r).toMatchObject({ id: s.id, status: 'approved', resolvedByEmail: 'a@b.co' });
      expect('resolutionNote' in r!).toBe(false);
      expect((await repo.buscarPorId(s.id))!.status).toBe('approved');
      expect(await repo.resolver('no-es-id', { status: 'rejected' })).toBeNull();
      expect(await repo.resolver(nuevoId(), { status: 'rejected' })).toBeNull();
      expect(await repo.buscarPorId('no-es-id')).toBeNull();
    });
  });

  it('un motivo en blanco se rechaza', async () => {
    await enA(async () => {
      await expect(repo.crear(nueva({ reason: '' }))).rejects.toBeInstanceOf(Error);
    });
  });

  it('aislamiento: la empresa B no ve ni resuelve las solicitudes de A', async () => {
    const s = await enA(() => repo.crear(nueva()));
    await enB(async () => {
      expect(await repo.listar({})).toEqual([]);
      expect(await repo.buscarPorId(s.id)).toBeNull();
      expect(await repo.buscarPendiente(sede, 'e1', '2026-09-10')).toBeNull();
      expect(await repo.resolver(s.id, { status: 'rejected' })).toBeNull();
    });
    expect(await enA(() => repo.buscarPorId(s.id))).toMatchObject({ status: 'pending' });
  });
});
