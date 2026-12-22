import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import type { NuevaFacturaEscaneada } from '../../domain/factura-escaneada';
import { AliasProveedorPgRepository } from './alias-proveedor.pg-repository';
import { FacturaEscaneadaPgRepository } from './factura-escaneada.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const P1 = '111111111111111111111111';
const P2 = '222222222222222222222222';
const S1 = '5a5a5a5a5a5a5a5a5a5a5a5a';
const S2 = '5b5b5b5b5b5b5b5b5b5b5b5b';
const SEDE1 = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const SEDE2 = 'c2c2c2c2c2c2c2c2c2c2c2c2';

describe('Facturas escaneadas y alias de proveedor sobre Postgres', () => {
  let base: BasePrueba;
  let scans: FacturaEscaneadaPgRepository;
  let alias: AliasProveedorPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    scans = new FacturaEscaneadaPgRepository(base.servicio);
    alias = new AliasProveedorPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const como = <T>(businessId: string, fn: () => Promise<T>) =>
    TenantContext.run({ businessId, dbName: `biz_${businessId}` } as never, fn);
  const enA = <T>(fn: () => Promise<T>) => como(A, fn);

  const nueva = (extra: Partial<NuevaFacturaEscaneada> = {}): NuevaFacturaEscaneada => ({
    pages: [{ imagePathname: 'p1' }],
    status: 'uploaded',
    createdByEmail: 'a@b.co',
    history: [],
    ...extra,
  });

  describe('FacturaEscaneada', () => {
    it('crear devuelve la forma de Mongo: defaults de subdocumentos, sin nulos ni seq', async () => {
      const f = await enA(() => scans.crear(nueva({ supplierDocNumber: ' 900 ', invoiceNumber: 'F-1' })));
      expect(f).toMatchObject({
        status: 'uploaded',
        extractions: 0,
        supplierMatch: 'unknown',
        supplierDocNumber: '900',
        invoiceNumber: 'F-1',
        lineDecisions: [],
        appliedTo: { expenseIds: [], createdProductIds: [] },
        history: [],
        createdByEmail: 'a@b.co',
      });
      expect(f._id).toBe(f.id);
      for (const k of ['seq', 'businessId', 'draft', 'sedeId', 'supplierId', 'uploaderSedeIds', 'error']) {
        expect(f).not.toHaveProperty(k);
      }
      expect((await enA(() => scans.buscarPorId(f.id)))!.id).toBe(f.id);
      expect(await enA(() => scans.buscarPorId('no-es-id'))).toBeNull();
    });

    it('guarda decisiones con los defaults y la ficha del producto normalizada (sku en mayúsculas, textos recortados)', async () => {
      const f = await enA(() =>
        scans.crear(
          nueva({
            lineDecisions: [
              {
                lineIndex: 0,
                productId: P1,
                createProduct: true,
                newProduct: { sku: ' ab-1 ', name: ' Harina ', cost: 10 },
              } as never,
            ],
          }),
        ),
      );
      expect(f.lineDecisions[0]).toMatchObject({
        target: 'inventory',
        createProduct: true,
        inPurchaseUnits: false,
        newProduct: { sku: 'AB-1', name: 'Harina', cost: 10 },
      });
    });

    it('las fechas de pages[].extractedAt y history[].at salen como Date; draft y raw salen tal cual se escribieron', async () => {
      const extractedAt = new Date('2026-12-01T10:00:00.123Z');
      const f = await enA(() =>
        scans.crear(
          nueva({
            pages: [{ imagePathname: 'p', extractedAt, raw: { fecha: '2026-12-01T10:00:00.123Z', n: 1 } }],
            draft: { issueDate: '2026-12-01T10:00:00.123Z', total: 5 },
          }),
        ),
      );
      await enA(() =>
        scans.actualizar(f.id, { status: 'extracted' }, [{ at: new Date('2026-12-02T00:00:00.000Z'), action: 'edited' as never, detail: 'x' }]),
      );
      const r = (await enA(() => scans.buscarPorId(f.id)))!;
      expect(r.pages[0]!.extractedAt).toEqual(extractedAt);
      expect(r.pages[0]!.extractedAt).toBeInstanceOf(Date);
      expect(r.history[0]!.at).toBeInstanceOf(Date);
      expect(r.pages[0]!.raw).toEqual({ fecha: '2026-12-01T10:00:00.123Z', n: 1 }); // texto sigue siendo texto
      expect(r.draft).toEqual({ issueDate: '2026-12-01T10:00:00.123Z', total: 5 });
    });

    it('actualizar escribe solo esos campos, agrega al historial y undefined quita el campo', async () => {
      const f = await enA(() => scans.crear(nueva({ supplierId: S1, sedeId: SEDE1, error: 'mal' })));
      await enA(() => scans.actualizar(f.id, { status: 'extracted', error: undefined, supplierId: S2 }, [{ at: new Date(), action: 'edited' as never }]));
      await enA(() => scans.actualizar(f.id, { draft: { a: 1 } }, [{ at: new Date(), action: 'edited' as never, detail: 'otro' }]));
      const r = (await enA(() => scans.buscarPorId(f.id)))!;
      expect(r).toMatchObject({ status: 'extracted', supplierId: S2, sedeId: SEDE1, draft: { a: 1 } });
      expect(r).not.toHaveProperty('error');
      expect(r.history).toHaveLength(2);
      expect(r.history[1]!.detail).toBe('otro');
      await enA(() => scans.actualizar('no-es-id', { status: 'applied' }));
      await enA(() => scans.actualizar(B.replace(/b/g, 'd'), { status: 'applied' })); // inexistente: no hace nada
    });

    it('sumarLecturas es atómica y devuelve el valor nuevo; fijarLecturas la fija', async () => {
      const f = await enA(() => scans.crear(nueva()));
      const r = await enA(() => Promise.all([1, 1, 1, 1].map(() => scans.sumarLecturas(f.id, 1))));
      expect([...r].sort()).toEqual([1, 2, 3, 4]);
      expect(await enA(() => scans.sumarLecturas(f.id, -1))).toBe(3);
      expect(await enA(() => scans.sumarLecturas('dddddddddddddddddddddddd', 1))).toBeUndefined();
      await enA(() => scans.fijarLecturas(f.id, 7));
      expect((await enA(() => scans.buscarPorId(f.id)))!.extractions).toBe(7);
    });

    it('la misma factura no se aplica dos veces (E11000), pero sí hay varios borradores', async () => {
      const a = await enA(() => scans.crear(nueva({ supplierDocNumber: '900', invoiceNumber: 'F-1' })));
      const b = await enA(() => scans.crear(nueva({ supplierDocNumber: '900', invoiceNumber: 'F-1' })));
      await enA(() => scans.actualizar(a.id, { status: 'applied' }));
      await expect(enA(() => scans.actualizar(b.id, { status: 'applied' }))).rejects.toMatchObject({ code: 11000 });
      // sin NIT o número, no aplica el índice
      const c = await enA(() => scans.crear(nueva({ status: 'applied' })));
      const d = await enA(() => scans.crear(nueva({ status: 'applied' })));
      expect(c.id).not.toBe(d.id);
      // crear ya aplicada y repetida
      await expect(
        enA(() => scans.crear(nueva({ status: 'applied', supplierDocNumber: '900', invoiceNumber: 'F-1' }))),
      ).rejects.toMatchObject({ code: 11000 });
    });

    it('listar: más recientes primero, filtro de estado, tope de 200', async () => {
      const x = await enA(() => scans.crear(nueva()));
      const y = await enA(() => scans.crear(nueva({ status: 'extracted' })));
      const z = await enA(() => scans.crear(nueva()));
      expect((await enA(() => scans.listar({ sedeIds: null }))).map((s) => s.id)).toEqual([z.id, y.id, x.id]);
      expect((await enA(() => scans.listar({ status: 'uploaded', sedeIds: null }))).map((s) => s.id)).toEqual([z.id, x.id]);
    });

    it('listar con sedes: las de esas sedes y las sin sede de su gente (o viejas sin uploaderSedeIds)', async () => {
      const enSede1 = await enA(() => scans.crear(nueva({ sedeId: SEDE1 })));
      await enA(() => scans.crear(nueva({ sedeId: SEDE2 })));
      const sinSedeSuya = await enA(() => scans.crear(nueva({ uploaderSedeIds: [SEDE1] })));
      await enA(() => scans.crear(nueva({ uploaderSedeIds: [SEDE2] })));
      const vieja = await enA(() => scans.crear(nueva()));
      const ids = (await enA(() => scans.listar({ sedeIds: [SEDE1] }))).map((s) => s.id).sort();
      expect(ids).toEqual([enSede1.id, sinSedeSuya.id, vieja.id].sort());
      // sin sedes permitidas: solo las viejas sin sede ni uploaderSedeIds
      const ninguna = (await enA(() => scans.listar({ sedeIds: [] }))).map((s) => s.id);
      expect(ninguna).toEqual([vieja.id]);
    });

    it('buscarHermana: mismo NIT y número, sin aplicar, la más antigua; respeta sedes', async () => {
      const mk = (extra: Partial<NuevaFacturaEscaneada>) =>
        enA(() => scans.crear(nueva({ supplierDocNumber: '900', invoiceNumber: 'F-9', ...extra })));
      const yo = await mk({ sedeId: SEDE1 });
      const otraSede = await mk({ sedeId: SEDE2 });
      const aplicada = await mk({ sedeId: SEDE1, status: 'applied' });
      const misma = await mk({ sedeId: SEDE1, status: 'extracted' });
      const sinSede = await mk({ uploaderSedeIds: [SEDE1] });
      await enA(() => scans.crear(nueva({ supplierDocNumber: '901', invoiceNumber: 'F-9', sedeId: SEDE1 })));
      void aplicada;
      const h = await enA(() => scans.buscarHermana(yo, null));
      expect(h!.id).toBe(otraSede.id); // la más antigua, sin restricción de sede
      const hs = await enA(() => scans.buscarHermana(yo, [SEDE1]));
      expect(hs!.id).toBe(misma.id);
      await enA(() => scans.eliminar(misma.id));
      expect((await enA(() => scans.buscarHermana(yo, [SEDE1])))!.id).toBe(sinSede.id);
      await enA(() => scans.eliminar(sinSede.id));
      expect(await enA(() => scans.buscarHermana(yo, [SEDE1]))).toBeNull();
    });

    it('aislamiento: la empresa B no ve ni modifica las facturas de A', async () => {
      const f = await enA(() => scans.crear(nueva({ supplierDocNumber: '900', invoiceNumber: 'F-1' })));
      expect(await como(B, () => scans.buscarPorId(f.id))).toBeNull();
      expect(await como(B, () => scans.listar({ sedeIds: null }))).toEqual([]);
      await como(B, () => scans.actualizar(f.id, { status: 'discarded' }));
      await como(B, () => scans.eliminar(f.id));
      expect(await como(B, () => scans.sumarLecturas(f.id, 1))).toBeUndefined();
      expect((await enA(() => scans.buscarPorId(f.id)))!.status).toBe('uploaded');
      // misma factura aplicada en otra empresa: el índice único es por empresa
      await enA(() => scans.crear(nueva({ status: 'applied', supplierDocNumber: '900', invoiceNumber: 'F-1' })));
      await como(B, () => scans.crear(nueva({ status: 'applied', supplierDocNumber: '900', invoiceNumber: 'F-1' })));
    });
  });

  describe('AliasProveedor', () => {
    const datos = { supplierId: S1, rawText: 'harina 1kg', textoOriginal: 'HARINA 1KG', productId: P1 };

    it('registrar crea (hits 1) y luego apunta al producto, suma un uso; un contenido ausente no borra el aprendido', async () => {
      await enA(() => alias.registrar({ ...datos, contenido: 500 }));
      let a = (await enA(() => alias.buscarPorProveedorYTexto(S1, 'harina 1kg')))!;
      expect(a).toMatchObject({ hits: 1, productId: P1, contenido: 500, textoOriginal: 'HARINA 1KG' });
      expect(a.lastUsedAt).toBeInstanceOf(Date);
      await enA(() => alias.registrar({ ...datos, textoOriginal: 'otro', productId: P2 }));
      await enA(() => alias.registrar({ ...datos, productId: P2, contenido: 0 }));
      a = (await enA(() => alias.buscarPorProveedorYTexto(S1, 'harina 1kg')))!;
      expect(a).toMatchObject({ hits: 3, productId: P2, contenido: 500, textoOriginal: 'HARINA 1KG' });
      await enA(() => alias.registrar({ ...datos, contenido: 250 }));
      expect((await enA(() => alias.buscarPorProveedorYTexto(S1, 'harina 1kg')))!.contenido).toBe(250);
    });

    it('registrar concurrente no pierde usos ni duplica', async () => {
      await enA(() => Promise.all([1, 2, 3, 4, 5].map(() => alias.registrar(datos))));
      const todos = await enA(() => alias.listarDeProveedor(S1));
      expect(todos).toHaveLength(1);
      expect(todos[0]!.hits).toBe(5);
    });

    it('crear: hits 0, y el nombre repetido del proveedor es un E11000', async () => {
      const a = await enA(() => alias.crear({ ...datos, rawText: ' sal ' }));
      expect(a).toMatchObject({ rawText: 'sal', hits: 0, productId: P1 });
      expect(a).not.toHaveProperty('contenido');
      expect(a._id).toBe(a.id);
      await expect(enA(() => alias.crear({ ...datos, rawText: 'sal' }))).rejects.toMatchObject({ code: 11000 });
      await enA(() => alias.crear({ ...datos, supplierId: S2, rawText: 'sal' })); // otro proveedor: sí
    });

    it('listar: filtros, más recientemente usados primero, vacíos al final', async () => {
      await enA(() => alias.crear({ ...datos, rawText: 'nunca-usado' }));
      await enA(() => alias.registrar({ ...datos, rawText: 'viejo' }));
      await new Promise((r) => setTimeout(r, 5));
      await enA(() => alias.registrar({ ...datos, rawText: 'nuevo', productId: P2 }));
      await enA(() => alias.registrar({ ...datos, supplierId: S2, rawText: 'x' }));
      expect((await enA(() => alias.listar({ supplierId: S1 }))).map((a) => a.rawText)).toEqual(['nuevo', 'viejo', 'nunca-usado']);
      expect((await enA(() => alias.listar({ productId: P2 }))).map((a) => a.rawText)).toEqual(['nuevo']);
      expect(await enA(() => alias.listarDeProveedor('no-es-id'))).toEqual([]);
    });

    it('actualizar: cambia producto y contenido (null lo quita); false si no existe', async () => {
      const a = await enA(() => alias.crear({ ...datos, contenido: 100 }));
      expect(await enA(() => alias.actualizar(a.id, { productId: P2 }))).toBe(true);
      expect(await enA(() => alias.actualizar(a.id, { contenido: null }))).toBe(true);
      const r = (await enA(() => alias.buscarPorProveedorYTexto(S1, 'harina 1kg')))!;
      expect(r.productId).toBe(P2);
      expect(r).not.toHaveProperty('contenido');
      expect(await enA(() => alias.actualizar(a.id, {}))).toBe(true);
      expect(await enA(() => alias.actualizar('dddddddddddddddddddddddd', { productId: P1 }))).toBe(false);
      expect(await enA(() => alias.actualizar('no-es-id', { productId: P1 }))).toBe(false);
    });

    it('eliminar; y aislamiento por empresa', async () => {
      const a = await enA(() => alias.crear(datos));
      expect(await como(B, () => alias.eliminar(a.id))).toBe(false);
      expect(await como(B, () => alias.listar({}))).toEqual([]);
      expect(await como(B, () => alias.actualizar(a.id, { productId: P2 }))).toBe(false);
      expect(await enA(() => alias.eliminar(a.id))).toBe(true);
      expect(await enA(() => alias.eliminar(a.id))).toBe(false);
      expect(await enA(() => alias.eliminar('no-es-id'))).toBe(false);
    });
  });
});
