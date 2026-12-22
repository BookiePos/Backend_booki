import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import type { NuevaListaPrecios } from '../../domain/producto-vendible';
import { priceListItems } from './catalog.schema';
import { ListaPreciosPgRepository } from './lista-precios.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

describe('ListaPreciosPgRepository', () => {
  let base: BasePrueba;
  let repo: ListaPreciosPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new ListaPreciosPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nueva = (name: string, extra: Partial<NuevaListaPrecios> = {}): NuevaListaPrecios => ({
    name,
    discountPercent: 0,
    items: [],
    active: true,
    ...extra,
  });

  it('crear guarda los renglones con su producto como cadena y devuelve ids como cadena con alias _id', async () => {
    const prod = nuevoId();
    const r = await enA(() =>
      repo.crear(nueva('  Mayorista ', { discountPercent: 10, items: [{ catalogProductId: prod, price: 2500, minQty: 12 }, { catalogProductId: prod, price: 2200, minQty: 50 }] })),
    );
    expect(r).toMatchObject({ name: 'Mayorista', discountPercent: 10, active: true });
    expect(r.items).toEqual([
      { catalogProductId: prod, price: 2500, minQty: 12 },
      { catalogProductId: prod, price: 2200, minQty: 50 },
    ]);
    expect(r.id).toMatch(/^[0-9a-f]{24}$/);
    expect(r._id).toBe(r.id);
    expect(r).not.toHaveProperty('description');
    expect(r).not.toHaveProperty('businessId');
    expect(r).not.toHaveProperty('seq');
  });

  it('un renglón sin cantidad mínima no trae minQty; el 0 sí se conserva', async () => {
    const prod = nuevoId();
    const r = await enA(() => repo.crear(nueva('L', { items: [{ catalogProductId: prod, price: 1 }, { catalogProductId: prod, price: 2, minQty: 0 }] })));
    expect(r.items[0]).toEqual({ catalogProductId: prod, price: 1 });
    expect(r.items[1]).toEqual({ catalogProductId: prod, price: 2, minQty: 0 });
  });

  it('crear sin renglones devuelve items []; el texto vacío de la descripción se conserva', async () => {
    const r = await enA(() => repo.crear(nueva('L', { description: '' })));
    expect(r.items).toEqual([]);
    expect(r.description).toBe('');
  });

  it('listar: activas o todas, por nombre, con sus renglones', async () => {
    const prod = nuevoId();
    await enA(async () => {
      await repo.crear(nueva('Zeta', { items: [{ catalogProductId: prod, price: 1 }] }));
      await repo.crear(nueva('Alfa', { items: [{ catalogProductId: prod, price: 2 }] }));
      await repo.crear(nueva('Inactiva', { active: false }));
      const activas = await repo.listar(true);
      expect(activas.map((l) => l.name)).toEqual(['Alfa', 'Zeta']);
      expect(activas.map((l) => l.items[0]!.price)).toEqual([2, 1]);
      expect((await repo.listar(false)).map((l) => l.name)).toEqual(['Alfa', 'Inactiva', 'Zeta']);
    });
  });

  it('listar con el mismo nombre desempata por orden de creación', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva('Igual'));
      const b = await repo.crear(nueva('Igual'));
      const c = await repo.crear(nueva('Igual'));
      expect((await repo.listar(false)).map((l) => l.id)).toEqual([a.id, b.id, c.id]);
    });
  });

  it('actualizar reemplaza los renglones, limpia la descripción con null y no toca lo ausente', async () => {
    const [p1, p2] = [nuevoId(), nuevoId()];
    await enA(async () => {
      const l = await repo.crear(nueva('A', { description: 'x', discountPercent: 5, items: [{ catalogProductId: p1, price: 100 }] }));
      const r = await repo.actualizar(l.id, { description: null, items: [{ catalogProductId: p2, price: 1 }, { catalogProductId: p1, price: 2, minQty: 3 }] });
      expect(r).toMatchObject({ name: 'A', discountPercent: 5, active: true });
      expect('description' in r!).toBe(false);
      expect(r!.items).toEqual([{ catalogProductId: p2, price: 1 }, { catalogProductId: p1, price: 2, minQty: 3 }]);
      expect(r!.updatedAt!.getTime()).toBeGreaterThanOrEqual(l.updatedAt!.getTime());
      // Solo el nombre: los renglones quedan.
      expect((await repo.actualizar(l.id, { name: 'B' }))!.items).toHaveLength(2);
      // Vaciar los renglones.
      expect((await repo.actualizar(l.id, { items: [] }))!.items).toEqual([]);
    });
  });

  it('actualizar sin cambios devuelve la lista igual; inexistente es null', async () => {
    await enA(async () => {
      const l = await repo.crear(nueva('A', { items: [{ catalogProductId: nuevoId(), price: 1 }] }));
      expect(await repo.actualizar(l.id, {})).toEqual(l);
      expect(await repo.actualizar(nuevoId(), { name: 'X' })).toBeNull();
    });
  });

  it('dos actualizaciones a la vez de los renglones dejan los de UNA de las dos, sin mezclar ni duplicar', async () => {
    const [p1, p2, p3] = [nuevoId(), nuevoId(), nuevoId()];
    const l = await enA(() => repo.crear(nueva('C', { items: [{ catalogProductId: p1, price: 1 }] })));
    const i1 = [{ catalogProductId: p1, price: 10 }, { catalogProductId: p2, price: 20 }];
    const i2 = [{ catalogProductId: p3, price: 30 }];
    await Promise.all([
      enA(() => repo.actualizar(l.id, { items: i1 })),
      enA(() => repo.actualizar(l.id, { items: i2 })),
      enA(() => repo.actualizar(l.id, { items: i1 })),
      enA(() => repo.actualizar(l.id, { items: i2 })),
    ]);
    const final = (await enA(() => repo.buscarPorId(l.id)))!.items;
    expect([JSON.stringify(i1), JSON.stringify(i2)]).toContain(JSON.stringify(final));
    expect(await base.db.select().from(priceListItems)).toHaveLength(final.length);
  });

  it('un id inválido no consulta', async () => {
    await enA(async () => {
      expect(await repo.buscarPorId('x')).toBeNull();
      expect(await repo.actualizar('x', { active: false })).toBeNull();
    });
  });

  it('aislamiento: la empresa B no ve ni modifica las listas de A ni sus renglones', async () => {
    const l = await enA(() => repo.crear(nueva('De A', { items: [{ catalogProductId: nuevoId(), price: 1 }] })));
    await enB(() => repo.crear(nueva('De B')));
    expect((await enB(() => repo.listar(false))).map((x) => x.name)).toEqual(['De B']);
    expect(await enB(() => repo.buscarPorId(l.id))).toBeNull();
    expect(await enB(() => repo.actualizar(l.id, { name: 'Robada', items: [] }))).toBeNull();
    const intacta = await enA(() => repo.buscarPorId(l.id));
    expect(intacta!.name).toBe('De A');
    expect(intacta!.items).toHaveLength(1);
  });
});
