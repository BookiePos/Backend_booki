import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { coreAuditLogs } from './core-audit.schema';
import { RegistroAuditoriaPgRepository } from './registro-auditoria.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';

describe('RegistroAuditoriaPgRepository', () => {
  let base: BasePrueba;
  let repo: RegistroAuditoriaPgRepository;
  const en = <T>(empresa: string, fn: () => Promise<T>) =>
    TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
  const enA = <T>(fn: () => Promise<T>) => en(A, fn);

  /** Siembra con la hora puesta (saltando RLS). */
  const sembrar = (id: string, at: string, o: Partial<typeof coreAuditLogs.$inferInsert> = {}) =>
    base.db.insert(coreAuditLogs).values({ id, businessId: A, method: 'POST', path: '/x', at: new Date(at), ...o });

  beforeAll(async () => {
    base = await basePrueba();
    repo = new RegistroAuditoriaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('es de solo agregar: no expone nada que edite o borre', () => {
    const metodos = Object.getOwnPropertyNames(RegistroAuditoriaPgRepository.prototype);
    expect(metodos.sort()).toEqual(['constructor', 'listar', 'modulos', 'registrar']);
  });

  it('la base tampoco deja editar ni borrar un registro (RLS sin política de update/delete)', async () => {
    await enA(() => repo.registrar({ method: 'POST', path: '/x', success: true }));
    const r = await enA(() =>
      base.servicio.tenantTx(async (tx) => {
        const editadas = await tx.update(coreAuditLogs).set({ path: '/otro' }).where(sql`true`).returning();
        const borradas = await tx.delete(coreAuditLogs).where(sql`true`).returning();
        return { editadas, borradas };
      }),
    );
    // Postgres no lanza: no hay política que muestre la fila a update/delete, así que no toca ninguna.
    expect(r.editadas).toEqual([]);
    expect(r.borradas).toEqual([]);
    const [fila] = await base.db.select().from(coreAuditLogs);
    expect(fila!.path).toBe('/x');
  });

  it('registrar agrega el registro con id y hora puestos por la base', async () => {
    await enA(async () => {
      await repo.registrar({
        method: 'POST',
        path: '/x',
        success: false,
        userEmail: 'a@b.c',
        statusCode: 500,
        action: 'einvoicing.certificado.reemplazado',
        detail: { huella: 'abc' },
      });
      const [r] = await repo.listar({ limit: 10 });
      expect(r).toMatchObject({
        method: 'POST',
        path: '/x',
        success: false,
        userEmail: 'a@b.c',
        statusCode: 500,
        detail: { huella: 'abc' },
      });
      expect(r!.id).toMatch(/^[0-9a-f]{24}$/);
      expect(r!._id).toBe(r!.id);
      expect(r!.at).toBeInstanceOf(Date);
    });
  });

  it('listar arma el filtro, lo más reciente primero, con tope, y devuelve ids string', async () => {
    await sembrar('000000000000000000000001', '2026-09-02T10:00:00Z', { userEmail: 'a@b.c', module: 'finance' });
    await sembrar('000000000000000000000002', '2026-09-05T10:00:00Z', { userEmail: 'a@b.c', module: 'finance' });
    await sembrar('000000000000000000000003', '2026-09-08T10:00:00Z', { userEmail: 'a@b.c', module: 'finance' });
    await sembrar('000000000000000000000004', '2026-09-06T10:00:00Z', { userEmail: 'otro@b.c', module: 'finance' });
    await sembrar('000000000000000000000005', '2026-09-06T10:00:00Z', { userEmail: 'a@b.c', module: 'sales' });
    await sembrar('000000000000000000000006', '2026-09-06T10:00:00Z', {
      userEmail: 'a@b.c',
      module: 'finance',
      method: 'DELETE',
    });
    await enA(async () => {
      const r = await repo.listar({
        userEmail: 'a@b.c',
        module: 'finance',
        method: 'POST',
        desde: new Date('2026-09-01T00:00:00Z'),
        hasta: new Date('2026-09-10T23:59:59Z'),
        limit: 2,
      });
      expect(r.map((x) => x.id)).toEqual(['000000000000000000000003', '000000000000000000000002']);
      const acotado = await repo.listar({ desde: new Date('2026-09-07T00:00:00Z'), limit: 50 });
      expect(acotado.map((x) => x.id)).toEqual(['000000000000000000000003']);
    });
  });

  it('listar sin filtros trae todo, del más reciente al más antiguo', async () => {
    await sembrar('000000000000000000000001', '2026-09-02T10:00:00Z');
    await sembrar('000000000000000000000002', '2026-09-03T10:00:00Z');
    await enA(async () => {
      expect((await repo.listar({ limit: 10 })).map((x) => x.id)).toEqual([
        '000000000000000000000002',
        '000000000000000000000001',
      ]);
    });
  });

  it('modulos devuelve los distintos, sin vacíos y ordenados', async () => {
    await sembrar('000000000000000000000001', '2026-09-02T10:00:00Z', { module: 'sales' });
    await sembrar('000000000000000000000002', '2026-09-02T10:00:00Z', { module: '' });
    await sembrar('000000000000000000000003', '2026-09-02T10:00:00Z', { module: 'finance' });
    await sembrar('000000000000000000000004', '2026-09-02T10:00:00Z', { module: 'sales' });
    await sembrar('000000000000000000000005', '2026-09-02T10:00:00Z');
    await enA(async () => {
      expect(await repo.modulos()).toEqual(['finance', 'sales']);
    });
  });

  it('aislamiento: la empresa B no ve los registros de A y los suyos no aparecen en A', async () => {
    await enA(() => repo.registrar({ method: 'POST', path: '/de-a', success: true, module: 'sales' }));
    await en(B, async () => {
      expect(await repo.listar({ limit: 10 })).toEqual([]);
      expect(await repo.modulos()).toEqual([]);
      await repo.registrar({ method: 'POST', path: '/de-b', success: true, module: 'b-mod' });
    });
    expect((await enA(() => repo.listar({ limit: 10 }))).map((x) => x.path)).toEqual(['/de-a']);
    expect(await enA(() => repo.modulos())).toEqual(['sales']);
  });

  it('un método o una ruta en blanco se rechaza como en Mongoose', async () => {
    await expect(enA(() => repo.registrar({ method: '', path: '/x', success: true }))).rejects.toBeInstanceOf(Error);
    await expect(enA(() => repo.registrar({ method: 'POST', path: '', success: true }))).rejects.toBeInstanceOf(Error);
  });
});
