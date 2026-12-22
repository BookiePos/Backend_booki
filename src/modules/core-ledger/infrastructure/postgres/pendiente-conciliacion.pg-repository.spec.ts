import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';

import { PendienteConciliacionPgRepository } from './pendiente-conciliacion.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const fallo = (o: Record<string, unknown> = {}) => ({ sourceType: 'sale', sourceId: 'v1', operacion: 'post' as const, error: 'boom', ...o });

describe('PendienteConciliacionPgRepository', () => {
  let base: BasePrueba;
  let repo: PendienteConciliacionPgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);
  const enA = <T>(fn: () => Promise<T>) => en(A, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new PendienteConciliacionPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('el pendiente se acumula por (origen, operación): upsert sobre el abierto, sumando intentos', async () => {
    await enA(() => repo.anotarFallo(fallo(), new Date('2026-09-01T10:00:00Z')));
    await enA(() => repo.anotarFallo(fallo({ error: 'x'.repeat(600) }), new Date('2026-09-02T10:00:00Z')));
    const [p, ...resto] = await enA(() => repo.listarAbiertos(10));
    expect(resto).toEqual([]);
    expect(p).toMatchObject({ sourceType: 'sale', sourceId: 'v1', operacion: 'post', intentos: 2, resuelto: false });
    expect(p!.error).toHaveLength(500);
    expect(p!.ultimoFallo).toEqual(new Date('2026-09-02T10:00:00Z'));
    expect(p!.id).toMatch(/^[0-9a-f]{24}$/);
    expect(p!._id).toBe(p!.id);
    // Otra operación sobre el mismo origen es otro pendiente.
    await enA(() => repo.anotarFallo(fallo({ operacion: 'reverse' }), new Date()));
    expect(await enA(() => repo.contarAbiertos())).toBe(2);
  });

  it('lista los abiertos con el último fallo primero y con tope', async () => {
    await enA(() => repo.anotarFallo(fallo({ sourceId: 'a' }), new Date('2026-09-01T00:00:00Z')));
    await enA(() => repo.anotarFallo(fallo({ sourceId: 'b' }), new Date('2026-09-03T00:00:00Z')));
    await enA(() => repo.anotarFallo(fallo({ sourceId: 'c' }), new Date('2026-09-02T00:00:00Z')));
    expect((await enA(() => repo.listarAbiertos(10))).map((p) => p.sourceId)).toEqual(['b', 'c', 'a']);
    expect(await enA(() => repo.listarAbiertos(2))).toHaveLength(2);
  });

  it('pagina los abiertos por id ascendente, a partir del último visto (exclusivo)', async () => {
    for (const s of ['a', 'b', 'c']) await enA(() => repo.anotarFallo(fallo({ sourceId: s }), new Date()));
    const p1 = await enA(() => repo.paginaDeAbiertos(null, 2));
    expect(p1).toHaveLength(2);
    const p2 = await enA(() => repo.paginaDeAbiertos(p1[1]!.id, 2));
    expect(p2).toHaveLength(1);
    expect([...p1, ...p2].map((p) => p.id)).toEqual([...p1, ...p2].map((p) => p.id).sort());
    expect(await enA(() => repo.paginaDeAbiertos(p2[0]!.id, 2))).toEqual([]);
  });

  it('resolver cierra los abiertos de ese origen y operación; un fallo nuevo abre otro', async () => {
    await enA(() => repo.anotarFallo(fallo(), new Date()));
    await enA(() => repo.anotarFallo(fallo({ operacion: 'reverse' }), new Date()));
    const cuando = new Date('2026-09-05T00:00:00Z');
    await enA(() => repo.resolver('sale', 'v1', 'post', cuando));
    const abiertos = await enA(() => repo.listarAbiertos(10));
    expect(abiertos.map((p) => p.operacion)).toEqual(['reverse']);
    expect(await enA(() => repo.contarAbiertos())).toBe(1);
    await enA(() => repo.anotarFallo(fallo(), new Date()));
    expect(await enA(() => repo.contarAbiertos())).toBe(2);
  });

  it('aislamiento: la empresa B no ve, cuenta, pagina ni resuelve los de A', async () => {
    await enA(() => repo.anotarFallo(fallo(), new Date()));
    expect(await en(B, () => repo.contarAbiertos())).toBe(0);
    expect(await en(B, () => repo.listarAbiertos(10))).toEqual([]);
    expect(await en(B, () => repo.paginaDeAbiertos(null, 10))).toEqual([]);
    await en(B, () => repo.resolver('sale', 'v1', 'post', new Date()));
    expect(await enA(() => repo.contarAbiertos())).toBe(1);
    // El mismo origen en B es un pendiente aparte, no suma intentos al de A.
    await en(B, () => repo.anotarFallo(fallo(), new Date()));
    expect((await enA(() => repo.listarAbiertos(10)))[0]!.intentos).toBe(1);
  });
});
