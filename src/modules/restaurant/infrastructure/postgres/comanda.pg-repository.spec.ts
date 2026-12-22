import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import type { NuevaComanda, NuevoItemComanda } from '../../domain/restaurante';
import type { TotalesComanda } from '../../domain/totales-comanda';
import { ComandaPgRepository } from './comanda.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);
const SEDE = '111111111111111111111111';
const SEDE2 = '222222222222222222222222';
const MESA = '333333333333333333333333';

const item = (extra: Partial<NuevoItemComanda> = {}): NuevoItemComanda => ({ name: 'Bandeja', qty: 2, unitPrice: 25_000, sentToKitchen: false, ...extra });
const tot = (subtotal: number): TotalesComanda => ({ subtotal, incAmount: subtotal * 0.08, tipAmount: subtotal * 0.1, total: subtotal * 1.18 });

describe('ComandaPgRepository', () => {
  let base: BasePrueba;
  let repo: ComandaPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new ComandaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  let n = 0;
  const nueva = (extra: Partial<NuevaComanda> = {}): NuevaComanda => ({
    number: `CM-${String(++n).padStart(6, '0')}`,
    sedeId: SEDE,
    tableId: MESA,
    tableName: 'Mesa 1',
    guests: 2,
    status: 'open',
    subtotal: 0,
    incRate: 8,
    incAmount: 0,
    tipRate: 10,
    tipAccepted: true,
    tipAmount: 0,
    total: 0,
    waiterEmail: 'a@b.co',
    ...extra,
  });

  it('crear devuelve ids como texto, _id alias, ítems vacíos y sin campos nulos', async () => {
    const c = await enA(() => repo.crear(nueva({ zone: 'Terraza' })));
    expect(c.id).toMatch(/^[0-9a-f]{24}$/);
    expect(c._id).toBe(c.id);
    expect([c.sedeId, c.tableId, c.zone]).toEqual([SEDE, MESA, 'Terraza']);
    expect(c.items).toEqual([]);
    for (const k of ['posOrderId', 'sentAt', 'billedAt', 'closedAt', 'cancelReason', 'seq', 'businessId']) expect(k in c).toBe(false);
  });

  it('el número es único por empresa', async () => {
    await enA(() => repo.crear(nueva({ number: 'CM-X' })));
    await expect(enA(() => repo.crear(nueva({ number: 'CM-X' })))).rejects.toThrow();
    await expect(enB(() => repo.crear(nueva({ number: 'CM-X' })))).resolves.toMatchObject({ number: 'CM-X' });
  });

  it('listar filtra por sedes y estado, la más reciente primero (aun creadas a la vez)', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva());
      const b = await repo.crear(nueva({ status: 'sent' }));
      const c = await repo.crear(nueva({ sedeId: SEDE2 }));
      expect((await repo.listar({ sedeIds: null })).map((x) => x.id)).toEqual([c.id, b.id, a.id]);
      expect((await repo.listar({ sedeIds: [SEDE] })).map((x) => x.id)).toEqual([b.id, a.id]);
      expect((await repo.listar({ sedeIds: [SEDE], estado: 'sent' })).map((x) => x.id)).toEqual([b.id]);
      expect(await repo.listar({ sedeIds: [] })).toEqual([]);
    });
  });

  it('buscarPorId con un id inválido o ausente es null', async () => {
    await enA(async () => {
      expect(await repo.buscarPorId('no-es-un-id')).toBeNull();
      expect(await repo.buscarPorId(nuevoId())).toBeNull();
    });
  });

  it('agregarItems AGREGA al final con id propio, guarda el producto y fija los totales', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva());
      const prod = nuevoId();
      const r1 = await repo.agregarItems(c.id, [item({ productId: prod, note: 'sin cebolla', station: 'cocina' }), item({ name: 'Jugo' })], tot(100_000));
      expect(r1!.items.map((i) => i.name)).toEqual(['Bandeja', 'Jugo']);
      expect(r1!.items[0]).toMatchObject({ productId: prod, note: 'sin cebolla', station: 'cocina', qty: 2, unitPrice: 25_000, sentToKitchen: false });
      expect(r1!.items[0]!._id).toMatch(/^[0-9a-f]{24}$/);
      expect('productId' in r1!.items[1]!).toBe(false);
      expect(r1).toMatchObject({ subtotal: 100_000, total: 118_000 });
      const r2 = await repo.agregarItems(c.id, [item({ name: 'Postre' })], tot(125_000));
      expect(r2!.items.map((i) => i.name)).toEqual(['Bandeja', 'Jugo', 'Postre']);
      expect(await repo.agregarItems(nuevoId(), [item()], tot(1))).toBeNull();
    });
  });

  it('dos agregarItems a la vez conservan los dos ítems', async () => {
    const c = await enA(() => repo.crear(nueva()));
    await enA(() =>
      Promise.all([repo.agregarItems(c.id, [item({ name: 'Uno' })], tot(1)), repo.agregarItems(c.id, [item({ name: 'Dos' })], tot(2))]),
    );
    expect((await enA(() => repo.buscarPorId(c.id)))!.items.map((i) => i.name).sort()).toEqual(['Dos', 'Uno']);
  });

  it('quitarItem saca solo el ítem con ese _id y fija los totales', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva());
      const lleno = (await repo.agregarItems(c.id, [item({ name: 'Uno' }), item({ name: 'Dos' })], tot(100)))!;
      const r = await repo.quitarItem(c.id, lleno.items[0]!._id, tot(50));
      expect(r!.items.map((i) => i.name)).toEqual(['Dos']);
      expect(r!.subtotal).toBe(50);
      // Un ítem que no existe no falla: solo se fijan los totales.
      expect((await repo.quitarItem(c.id, nuevoId(), tot(60)))!.items).toHaveLength(1);
      expect(await repo.quitarItem(nuevoId(), nuevoId(), tot(1))).toBeNull();
    });
  });

  it('quitar y agregar a la vez no pierden ni resucitan ítems', async () => {
    const c = await enA(() => repo.crear(nueva()));
    const lleno = (await enA(() => repo.agregarItems(c.id, [item({ name: 'Uno' })], tot(1))))!;
    await enA(() => Promise.all([repo.quitarItem(c.id, lleno.items[0]!._id, tot(0)), repo.agregarItems(c.id, [item({ name: 'Dos' })], tot(2))]));
    expect((await enA(() => repo.buscarPorId(c.id)))!.items.map((i) => i.name)).toEqual(['Dos']);
  });

  it('enviarACocina marca todos los ítems, el estado y la hora', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva());
      await repo.agregarItems(c.id, [item(), item({ name: 'Jugo' })], tot(10));
      const hora = new Date('2026-10-13T12:00:00Z');
      const r = await repo.enviarACocina(c.id, hora);
      expect(r).toMatchObject({ status: 'sent', sentAt: hora });
      expect(r!.items.every((i) => i.sentToKitchen)).toBe(true);
      expect(await repo.enviarACocina(nuevoId(), hora)).toBeNull();
    });
  });

  it('actualizar guarda la cuenta POS y con null la quita; aplica solo lo que viene', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva());
      const pos = nuevoId();
      const cerrada = new Date('2026-10-13T13:00:00Z');
      const r = await repo.actualizar(c.id, { status: 'billed', posOrderId: pos, tipAccepted: false, totales: tot(10), billedAt: cerrada, cancelReason: '' });
      expect(r).toMatchObject({ status: 'billed', posOrderId: pos, tipAccepted: false, subtotal: 10, tipRate: 10, billedAt: cerrada, cancelReason: '' });
      const sin = await repo.actualizar(c.id, { posOrderId: null });
      expect('posOrderId' in sin!).toBe(false);
      expect((await repo.actualizar(c.id, {}))!.status).toBe('billed');
      expect(await repo.actualizar(nuevoId(), { status: 'closed' })).toBeNull();
    });
  });

  it('aislamiento: la empresa B no ve ni modifica comandas de A', async () => {
    const c = await enA(() => repo.crear(nueva()));
    const lleno = (await enA(() => repo.agregarItems(c.id, [item()], tot(10))))!;
    await enB(async () => {
      expect(await repo.buscarPorId(c.id)).toBeNull();
      expect(await repo.listar({ sedeIds: null })).toEqual([]);
      expect(await repo.agregarItems(c.id, [item({ name: 'Intruso' })], tot(1))).toBeNull();
      expect(await repo.quitarItem(c.id, lleno.items[0]!._id, tot(1))).toBeNull();
      expect(await repo.enviarACocina(c.id, new Date())).toBeNull();
      expect(await repo.actualizar(c.id, { status: 'cancelled' })).toBeNull();
    });
    const a = (await enA(() => repo.buscarPorId(c.id)))!;
    expect(a).toMatchObject({ status: 'open', subtotal: 10 });
    expect(a.items).toHaveLength(1);
    expect(a.items[0]!.sentToKitchen).toBe(false);
  });
});
