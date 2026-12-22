import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { AsistenciaPgRepository } from './asistencia.pg-repository';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

describe('AsistenciaPgRepository', () => {
  let base: BasePrueba;
  let repo: AsistenciaPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new AsistenciaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const sede = nuevoId();
  const clave = (extra: Record<string, string> = {}) => ({ sedeId: sede, employeeId: 'emp1', workDate: '2026-09-10', ...extra });

  it('fijar crea la marca (sedeId como cadena) y devuelve id y _id', async () => {
    const r = await enA(() => repo.fijar(clave(), { checkIn: '08:00', checkOut: '16:00', hours: 8, employeeName: 'Ana' }));
    expect(r).toMatchObject({ sedeId: sede, employeeId: 'emp1', workDate: '2026-09-10', checkIn: '08:00', hours: 8, employeeName: 'Ana' });
    expect(r.id).toMatch(/^[0-9a-f]{24}$/);
    expect(r._id).toBe(r.id);
    expect('note' in r).toBe(false);
  });

  it('fijar sobre la misma clave reemplaza solo los valores dados y no duplica la marca', async () => {
    await enA(async () => {
      const a = await repo.fijar(clave(), { checkIn: '08:00', hours: 0, employeeName: 'Ana', note: 'n' });
      const b = await repo.fijar(clave(), { checkOut: '17:00', hours: 9, employeeName: 'Ana B', checkIn: undefined });
      expect(b.id).toBe(a.id);
      // `undefined` no se toca (como el $set de Mongoose); lo demás se reemplaza.
      expect(b).toMatchObject({ checkIn: '08:00', checkOut: '17:00', hours: 9, employeeName: 'Ana B', note: 'n' });
      expect(await repo.listarDelDia(sede, '2026-09-10')).toHaveLength(1);
    });
  });

  it('dos fijar a la vez sobre la misma clave dejan una sola marca', async () => {
    const valores = { checkIn: '08:00', hours: 1, employeeName: 'Ana' };
    await Promise.all([1, 2, 3].map(() => enA(() => repo.fijar(clave(), valores))));
    expect(await enA(() => repo.listarDelDia(sede, '2026-09-10'))).toHaveLength(1);
  });

  it('buscar y listarDelDia filtran por sede, empleado y día; el día va por nombre', async () => {
    await enA(async () => {
      await repo.fijar(clave({ employeeId: 'e2' }), { hours: 1, employeeName: 'Zoe' });
      await repo.fijar(clave({ employeeId: 'e1' }), { hours: 1, employeeName: 'Ana' });
      await repo.fijar(clave({ workDate: '2026-09-11' }), { hours: 1, employeeName: 'Otro' });
      expect(await repo.buscar(clave({ employeeId: 'nadie' }))).toBeNull();
      expect((await repo.buscar(clave({ employeeId: 'e1' })))!.employeeName).toBe('Ana');
      expect((await repo.listarDelDia(sede, '2026-09-10')).map((m) => m.employeeName)).toEqual(['Ana', 'Zoe']);
      expect(await repo.listarDelDia(nuevoId(), '2026-09-10')).toEqual([]);
    });
  });

  describe('resumir', () => {
    const siembra = async (s2 = nuevoId()) => {
      await repo.fijar(clave({ workDate: '2026-09-01' }), { hours: 8, employeeName: 'Ana vieja' });
      await repo.fijar(clave({ workDate: '2026-09-02' }), { hours: 8, employeeName: 'Ana' });
      await repo.fijar(clave({ workDate: '2026-09-03' }), { hours: 0, employeeName: 'Ana' });
      await repo.fijar(clave({ workDate: '2026-10-01' }), { hours: 8, employeeName: 'Fuera de rango' });
      await repo.fijar({ sedeId: s2, employeeId: 'emp2', workDate: '2026-09-05' }, { hours: 4.5, employeeName: 'Beto' });
      return s2;
    };

    it('suma horas y días por empleado y sede (solo marcas con horas), con el último nombre y por nombre', async () => {
      await enA(async () => {
        const s2 = await siembra();
        const r = await repo.resumir({ desde: '2026-09-01', hasta: '2026-09-30' });
        expect(r).toEqual([
          { employeeId: 'emp1', sedeId: sede, employeeName: 'Ana', hours: 16, days: 2 },
          { employeeId: 'emp2', sedeId: s2, employeeName: 'Beto', hours: 4.5, days: 1 },
        ]);
      });
    });

    it('filtra por una sede o por el alcance; alcance vacío no trae nada y null trae todo', async () => {
      await enA(async () => {
        const s2 = await siembra();
        const rango = { desde: '2026-09-01', hasta: '2026-09-30' };
        expect((await repo.resumir({ ...rango, sedeId: s2 })).map((f) => f.employeeId)).toEqual(['emp2']);
        expect((await repo.resumir({ ...rango, sedeIds: [sede] })).map((f) => f.employeeId)).toEqual(['emp1']);
        expect(await repo.resumir({ ...rango, sedeIds: [] })).toEqual([]);
        expect(await repo.resumir({ ...rango, sedeIds: null })).toHaveLength(2);
        // `sedeId` manda sobre `sedeIds`.
        expect((await repo.resumir({ ...rango, sedeId: s2, sedeIds: [sede] })).map((f) => f.employeeId)).toEqual(['emp2']);
      });
    });
  });

  it('listarTurnos pide lo mínimo para clasificar horas, en el rango y para esos empleados', async () => {
    await enA(async () => {
      await repo.fijar(clave({ workDate: '2026-09-01' }), { checkIn: '08:00', hours: 4, employeeName: 'Ana' });
      await repo.fijar(clave({ workDate: '2026-10-01' }), { checkIn: '08:00', hours: 4, employeeName: 'Ana' });
      await repo.fijar(clave({ employeeId: 'otro', workDate: '2026-09-01' }), { hours: 4, employeeName: 'Otro' });
      const r = await repo.listarTurnos(['emp1'], '2026-08-31', '2026-09-30');
      expect(r).toEqual([{ employeeId: 'emp1', workDate: '2026-09-01', checkIn: '08:00', checkOut: undefined }]);
      expect(await repo.listarTurnos([], '2026-08-31', '2026-09-30')).toEqual([]);
    });
  });

  it('aislamiento: la empresa B no ve ni pisa las marcas de A, y tiene las suyas con la misma clave', async () => {
    const a = await enA(() => repo.fijar(clave(), { hours: 8, employeeName: 'Ana' }));
    await enB(async () => {
      expect(await repo.buscar(clave())).toBeNull();
      expect(await repo.listarDelDia(sede, '2026-09-10')).toEqual([]);
      expect(await repo.resumir({ desde: '2026-09-01', hasta: '2026-09-30' })).toEqual([]);
      expect(await repo.listarTurnos(['emp1'], '2026-09-01', '2026-09-30')).toEqual([]);
      const b = await repo.fijar(clave(), { hours: 1, employeeName: 'Ana B' });
      expect(b.id).not.toBe(a.id);
    });
    expect(await enA(() => repo.buscar(clave()))).toMatchObject({ id: a.id, hours: 8, employeeName: 'Ana' });
  });
});
