import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { AsientoYaReversadoError, OrigenVivoDuplicadoError, type NuevoAsiento } from '../../domain/asiento';
import { AsientoPgRepository } from './asiento.pg-repository';
import { ledgerJournalEntries, ledgerJournalLines } from './core-ledger.schema';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SEDE1 = '111111111111111111111111';
const SEDE2 = '222222222222222222222222';

const nuevo = (o: Partial<NuevoAsiento> = {}): NuevoAsiento => ({
  date: '2026-09-10',
  sourceType: 'sale',
  sourceId: 'v1',
  lines: [
    { accountCode: '1105', accountName: 'Caja', debit: 1000, credit: 0 },
    { accountCode: '4135', accountName: 'Ventas', debit: 0, credit: 1000 },
  ],
  totalDebit: 1000,
  totalCredit: 1000,
  ...o,
});

describe('AsientoPgRepository', () => {
  let base: BasePrueba;
  let repo: AsientoPgRepository;
  const en = <T>(empresa: string, fn: () => Promise<T>) =>
    TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
  const enA = <T>(fn: () => Promise<T>) => en(A, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new AsientoPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('el libro no se edita ni se borra: solo registrar, consultar y reversar', () => {
    const metodos = Object.getOwnPropertyNames(AsientoPgRepository.prototype).filter((m) => !m.startsWith('constructor'));
    expect(metodos.sort()).toEqual(
      [
        'aniosConMovimiento',
        'buscarPorId',
        'buscarVivoPorOrigen',
        'conRenglones',
        'crearConNumero',
        'listar',
        'registrar',
        'renglonesDeOrigenes',
        'reversar',
        'siguienteNumero',
        'totalesPorCuenta',
        'totalesPorCuentaYSede',
      ].sort(),
    );
  });

  describe('registrar', () => {
    it('guarda con el consecutivo AS-n de un contador atómico, los renglones en orden y ids string', async () => {
      const a = await enA(() => repo.registrar(nuevo({ lines: [
        { accountCode: ' 1105 ', accountName: 'Caja', debit: 1000, credit: 0, sedeId: SEDE1, memo: ' m ' },
        { accountCode: '4135', accountName: 'Ventas', debit: 0, credit: 1000 },
      ] })));
      const b = await enA(() => repo.registrar(nuevo({ sourceId: 'v2' })));
      expect(a.number).toBe('AS-000001');
      expect(b.number).toBe('AS-000002');
      expect(a.id).toMatch(/^[0-9a-f]{24}$/);
      expect(a._id).toBe(a.id);
      expect(a.reversalOf).toBeNull();
      expect(a.reversedBy).toBeNull();
      expect(a.lines).toEqual([
        { accountCode: '1105', accountName: 'Caja', debit: 1000, credit: 0, sedeId: SEDE1, memo: 'm' },
        { accountCode: '4135', accountName: 'Ventas', debit: 0, credit: 1000 },
      ]);
      expect(a.totalDebit).toBe(1000);
      expect(a.createdAt).toBeInstanceOf(Date);
    });

    it('la primera vez el contador arranca en el mayor consecutivo que ya existe', async () => {
      await base.db.insert(ledgerJournalEntries).values({
        id: '000000000000000000000001', businessId: A, number: 'AS-000041', date: '2026-01-01',
        sourceType: 'manual', totalDebit: 0, totalCredit: 0,
      });
      const a = await enA(() => repo.registrar(nuevo()));
      expect(a.number).toBe('AS-000042');
    });

    it('si el número ya está tomado (contador atrás), reintenta con el siguiente', async () => {
      await enA(() => repo.registrar(nuevo()));
      // Alguien ocupa AS-000002 sin pasar por el contador.
      await base.db.insert(ledgerJournalEntries).values({
        id: '000000000000000000000002', businessId: A, number: 'AS-000002', date: '2026-01-01',
        sourceType: 'manual', totalDebit: 0, totalCredit: 0,
      });
      const c = await enA(() => repo.registrar(nuevo({ sourceId: 'v9' })));
      expect(c.number).toBe('AS-000003');
    });

    it('el índice de origen vivo se traduce a OrigenVivoDuplicadoError, y no deja renglones huérfanos', async () => {
      await enA(() => repo.registrar(nuevo()));
      await expect(enA(() => repo.registrar(nuevo()))).rejects.toBeInstanceOf(OrigenVivoDuplicadoError);
      const renglones = await base.db.select().from(ledgerJournalLines);
      expect(renglones).toHaveLength(2);
    });

    it('sin sourceId (manuales) no choca; mismo origen en otra empresa tampoco', async () => {
      await enA(() => repo.registrar(nuevo({ sourceId: undefined })));
      await enA(() => repo.registrar(nuevo({ sourceId: undefined })));
      await en(B, () => repo.registrar(nuevo()));
      await enA(() => repo.registrar(nuevo()));
    });

    it('cada empresa lleva su propio consecutivo', async () => {
      await enA(() => repo.registrar(nuevo()));
      const b = await en(B, () => repo.registrar(nuevo()));
      expect(b.number).toBe('AS-000001');
    });
  });

  describe('reversar', () => {
    it('crea el contra-asiento enlazado y marca el original (único puntero mutable), en una transacción', async () => {
      const orig = await enA(() => repo.registrar(nuevo()));
      const contra = await enA(() =>
        repo.reversar(orig.id, nuevo({ sourceType: 'reversal:sale', lines: [...nuevo().lines].reverse() })),
      );
      expect(contra.reversalOf).toBe(orig.id);
      const releido = await enA(() => repo.buscarPorId(orig.id));
      expect(releido!.reversedBy).toBe(contra.id);
      // Ya no es "vivo": el origen queda libre para un reposteo.
      expect(await enA(() => repo.buscarVivoPorOrigen('sale', 'v1'))).toBeNull();
      await enA(() => repo.registrar(nuevo()));
    });

    it('un segundo contra-asiento lanza AsientoYaReversadoError', async () => {
      const orig = await enA(() => repo.registrar(nuevo()));
      await enA(() => repo.reversar(orig.id, nuevo({ sourceType: 'reversal:sale' })));
      await expect(enA(() => repo.reversar(orig.id, nuevo({ sourceType: 'reversal:sale' })))).rejects.toBeInstanceOf(
        AsientoYaReversadoError,
      );
    });

    it('si el contra-asiento ya existe pero el original quedó sin puntero, lo repara y avisa', async () => {
      const orig = await enA(() => repo.registrar(nuevo()));
      const contra = await enA(() => repo.reversar(orig.id, nuevo({ sourceType: 'reversal:sale' })));
      // Estado roto fabricado a mano (dato viejo de Mongo): el trigger de
      // inmutabilidad lo prohíbe, así que se apaga solo para prepararlo.
      await base.pg.exec('alter table app.ledger_journal_entries disable trigger ledger_journal_entries_inmutable');
      await base.db.execute(sql`update app.ledger_journal_entries set reversed_by = null where id = ${orig.id}`);
      await base.pg.exec('alter table app.ledger_journal_entries enable trigger ledger_journal_entries_inmutable');
      await expect(enA(() => repo.reversar(orig.id, nuevo({ sourceType: 'reversal:sale' })))).rejects.toBeInstanceOf(
        AsientoYaReversadoError,
      );
      expect((await enA(() => repo.buscarPorId(orig.id)))!.reversedBy).toBe(contra.id);
    });

    it('sin original en la empresa, el contra se guarda y no toca nada ajeno (como Mongo, que no lo verifica)', async () => {
      const r = await enA(() =>
        repo.reversar('cccccccccccccccccccccccc', nuevo({ sourceType: 'reversal:sale' })),
      );
      // Sin FK ni original, el contra se guarda (como en Mongo, que no verifica).
      expect(r.reversalOf).toBe('cccccccccccccccccccccccc');
    });
  });

  describe('inmutabilidad en la base (RLS: select, insert y marcar reversado)', () => {
    it('no se pueden borrar asientos ni renglones', async () => {
      await enA(() => repo.registrar(nuevo()));
      const r = await enA(() =>
        base.servicio.tenantTx(async (tx) => ({
          asientos: await tx.delete(ledgerJournalEntries).where(sql`true`).returning(),
          renglones: await tx.delete(ledgerJournalLines).where(sql`true`).returning(),
        })),
      );
      expect(r.asientos).toEqual([]);
      expect(r.renglones).toEqual([]);
      expect(await base.db.select().from(ledgerJournalEntries)).toHaveLength(1);
      expect(await base.db.select().from(ledgerJournalLines)).toHaveLength(2);
    });

    it('los renglones no se editan', async () => {
      await enA(() => repo.registrar(nuevo()));
      const r = await enA(() =>
        base.servicio.tenantTx((tx) => tx.update(ledgerJournalLines).set({ debit: 1 }).where(sql`true`).returning()),
      );
      expect(r).toEqual([]);
      const filas = await base.db.select().from(ledgerJournalLines);
      expect(filas.map((f) => f.debit).sort()).toEqual([0, 1000]);
    });

    it('un asiento ya reversado no se puede volver a tocar; uno sin reversar solo por el puntero del repositorio', async () => {
      const orig = await enA(() => repo.registrar(nuevo()));
      const contra = await enA(() => repo.reversar(orig.id, nuevo({ sourceType: 'reversal:sale' })));
      const r = await enA(() =>
        base.servicio.tenantTx(async (tx) => ({
          sobreReversado: await tx
            .update(ledgerJournalEntries)
            .set({ memo: 'x', reversedBy: null })
            .where(sql`id = ${orig.id}`)
            .returning(),
        })),
      );
      expect(r.sobreReversado).toEqual([]);
      const [fila] = await base.db.select().from(ledgerJournalEntries).where(sql`id = ${orig.id}`);
      expect(fila!.reversedBy).toBe(contra.id);
      expect(fila!.memo).toBeNull();
    });

    it('no se puede insertar un asiento de otra empresa', async () => {
      await expect(
        enA(() =>
          base.servicio.tenantTx((tx) =>
            tx.insert(ledgerJournalEntries).values({
              id: '000000000000000000000009', businessId: B, number: 'AS-000001', date: '2026-01-01',
              sourceType: 'manual', totalDebit: 0, totalCredit: 0,
            }),
          ),
        ),
      ).rejects.toThrow();
    });
  });

  describe('inmutabilidad contra quien salta RLS (triggers de la migración 0003)', () => {
    // `base.db` es el superusuario: RLS no lo frena, los triggers sí.
    const RECHAZO = { cause: { message: expect.stringMatching(/inmutable|solo se marca|contra-asiento/) } };

    it('el dueño no puede editar, borrar ni re-apuntar asientos, ni tocar renglones', async () => {
      const orig = await enA(() => repo.registrar(nuevo()));
      const otro = await enA(() => repo.registrar(nuevo({ sourceId: 'otro' })));
      const enOrig = sql`id = ${orig.id}`;
      await expect(base.db.update(ledgerJournalEntries).set({ totalDebit: 1 }).where(enOrig)).rejects.toMatchObject(RECHAZO);
      await expect(base.db.delete(ledgerJournalEntries).where(enOrig)).rejects.toMatchObject(RECHAZO);
      // reversed_by debe apuntar a un contra-asiento DE ESTE asiento.
      await expect(
        base.db.update(ledgerJournalEntries).set({ reversedBy: otro.id }).where(enOrig),
      ).rejects.toMatchObject(RECHAZO);
      await expect(base.db.update(ledgerJournalLines).set({ debit: 1 })).rejects.toMatchObject(RECHAZO);
      await expect(base.db.delete(ledgerJournalLines)).rejects.toMatchObject(RECHAZO);
    });

    it('la reversa del repositorio sigue pasando (marca reversed_by una sola vez)', async () => {
      const orig = await enA(() => repo.registrar(nuevo()));
      const contra = await enA(() => repo.reversar(orig.id, nuevo({ sourceType: 'reversal:sale' })));
      const [fila] = await base.db.select().from(ledgerJournalEntries).where(sql`id = ${orig.id}`);
      expect(fila!.reversedBy).toBe(contra.id);
      await expect(
        base.db.update(ledgerJournalEntries).set({ reversedBy: contra.id }).where(sql`id = ${orig.id}`),
      ).rejects.toMatchObject(RECHAZO);
    });
  });

  describe('consultas', () => {
    it('buscarPorId: null si no existe o no es un id válido', async () => {
      expect(await enA(() => repo.buscarPorId('aaaaaaaaaaaaaaaaaaaaaaa1'))).toBeNull();
      expect(await enA(() => repo.buscarPorId('x'))).toBeNull();
    });

    it('buscarVivoPorOrigen solo entre asientos vivos: originales sin reversar', async () => {
      const orig = await enA(() => repo.registrar(nuevo()));
      expect((await enA(() => repo.buscarVivoPorOrigen('sale', 'v1')))!.id).toBe(orig.id);
      await enA(() => repo.reversar(orig.id, nuevo({ sourceType: 'reversal:sale' })));
      expect(await enA(() => repo.buscarVivoPorOrigen('sale', 'v1'))).toBeNull();
    });

    it('listar: del más reciente al más antiguo, con tope y filtros', async () => {
      await enA(() => repo.registrar(nuevo({ date: '2026-09-01', sourceId: 'a' })));
      await enA(() => repo.registrar(nuevo({ date: '2026-09-20', sourceId: 'b', sourceType: 'expense' })));
      await enA(() => repo.registrar(nuevo({ date: '2026-09-10', sourceId: 'c' })));
      expect((await enA(() => repo.listar({ limit: 10 }))).map((x) => x.sourceId)).toEqual(['b', 'c', 'a']);
      expect(await enA(() => repo.listar({ limit: 2 }))).toHaveLength(2);
      expect((await enA(() => repo.listar({ limit: 10, from: '2026-09-05', to: '2026-09-15' }))).map((x) => x.sourceId)).toEqual(['c']);
      expect((await enA(() => repo.listar({ limit: 10, sourceType: 'expense' }))).map((x) => x.sourceId)).toEqual(['b']);
      const porCuenta = await enA(() => repo.listar({ limit: 10, accountCode: '4135' }));
      expect(porCuenta).toHaveLength(3);
      expect(porCuenta[0]!.lines).toHaveLength(2);
      expect(await enA(() => repo.listar({ limit: 10, accountCode: '9999' }))).toEqual([]);
    });

    describe('alcance por sedes', () => {
      const conSede = (sede: string | undefined, id: string) =>
        nuevo({
          sourceId: id,
          lines: [
            { accountCode: '1105', accountName: 'Caja', debit: 10, credit: 0, sedeId: sede },
            { accountCode: '4135', accountName: 'Ventas', debit: 0, credit: 10, sedeId: sede },
          ],
        });

      it('solo asientos cuyos renglones caen TODOS en esas sedes; los de nivel empresa quedan fuera', async () => {
        await enA(() => repo.registrar(conSede(SEDE1, 's1')));
        await enA(() => repo.registrar(conSede(SEDE2, 's2')));
        await enA(() => repo.registrar(conSede(undefined, 'sin')));
        await enA(() =>
          repo.registrar(
            nuevo({
              sourceId: 'mixto',
              lines: [
                { accountCode: '1105', accountName: 'Caja', debit: 10, credit: 0, sedeId: SEDE1 },
                { accountCode: '4135', accountName: 'Ventas', debit: 0, credit: 10, sedeId: SEDE2 },
              ],
            }),
          ),
        );
        const ids = async (sedes: string[]) => (await enA(() => repo.listar({ limit: 10, sedeIds: sedes }))).map((x) => x.sourceId).sort();
        expect(await ids([SEDE1])).toEqual(['s1']);
        expect(await ids([SEDE1, SEDE2])).toEqual(['mixto', 's1', 's2']);
      });

      it('lista vacía o sin ids válidos: [] sin consultar', async () => {
        await enA(() => repo.registrar(conSede(SEDE1, 's1')));
        expect(await enA(() => repo.listar({ limit: 10, sedeIds: [] }))).toEqual([]);
        expect(await enA(() => repo.listar({ limit: 10, sedeIds: ['x'] }))).toEqual([]);
      });
    });

    it('renglonesDeOrigenes: todos los renglones de los asientos de esos orígenes que tocan la cuenta', async () => {
      await enA(() => repo.registrar(nuevo({ sourceId: 'a' })));
      await enA(() => repo.registrar(nuevo({ sourceId: 'b', sourceType: 'expense' })));
      await enA(() => repo.registrar(nuevo({ sourceId: 'c', date: '2027-01-01' })));
      const r = await enA(() => repo.renglonesDeOrigenes({ from: '2026-01-01', to: '2026-12-31' }, ['sale'], '1105'));
      expect(r.map((l) => l.accountCode).sort()).toEqual(['1105', '4135']);
      expect(await enA(() => repo.renglonesDeOrigenes({ from: '2026-01-01', to: '2026-12-31' }, ['sale'], '9999'))).toEqual([]);
      expect(await enA(() => repo.renglonesDeOrigenes({ from: '2026-01-01', to: '2026-12-31' }, [], '1105'))).toEqual([]);
    });

    it('totalesPorCuenta: rango, orígenes excluidos y sede, agrupado por cuenta', async () => {
      await enA(() => repo.registrar(nuevo({ sourceId: 'a', date: '2026-09-01' })));
      await enA(() =>
        repo.registrar(
          nuevo({
            sourceId: 'b',
            date: '2026-09-02',
            sourceType: 'cierre_anual',
            // Cuadrado: la base exige débitos = créditos (ledger_je_totales_ok).
            lines: [
              { accountCode: '1105', accountName: 'Caja', debit: 500, credit: 0, sedeId: SEDE1 },
              { accountCode: '3605', accountName: 'Utilidad del ejercicio', debit: 0, credit: 500 },
            ],
            totalDebit: 500,
            totalCredit: 500,
          }),
        ),
      );
      await enA(() => repo.registrar(nuevo({ sourceId: 'c', date: '2026-10-01' })));
      const por = async (f: Parameters<AsientoPgRepository['totalesPorCuenta']>[0]) =>
        Object.fromEntries((await enA(() => repo.totalesPorCuenta(f))).map((t) => [t.code, [t.debit, t.credit]]));
      expect(await por({})).toEqual({ '1105': [2500, 0], '3605': [0, 500], '4135': [0, 2000] });
      expect(await por({ from: '2026-09-01', to: '2026-09-30' })).toEqual({ '1105': [1500, 0], '3605': [0, 500], '4135': [0, 1000] });
      expect(await por({ excluirOrigenes: ['cierre_anual'] })).toEqual({ '1105': [2000, 0], '4135': [0, 2000] });
      expect(await por({ sedeId: SEDE1 })).toEqual({ '1105': [500, 0] });
    });

    it('totalesPorCuentaYSede: todo hasta la fecha, por cuenta y sede (null = nivel empresa)', async () => {
      await enA(() => repo.registrar(nuevo({ sourceId: 'a', date: '2026-09-01' })));
      await enA(() =>
        repo.registrar(
          nuevo({
            sourceId: 'b',
            date: '2026-09-05',
            lines: [{ accountCode: '1105', accountName: 'Caja', debit: 300, credit: 0, sedeId: SEDE1 }],
          }),
        ),
      );
      await enA(() => repo.registrar(nuevo({ sourceId: 'c', date: '2026-12-01' })));
      const r = await enA(() => repo.totalesPorCuentaYSede('2026-09-30'));
      const porClave = Object.fromEntries(r.map((t) => [`${t.code}|${t.sedeId}`, [t.debit, t.credit]]));
      expect(porClave).toEqual({ '1105|null': [1000, 0], '4135|null': [0, 1000], [`1105|${SEDE1}`]: [300, 0] });
    });

    it('aniosConMovimiento: años como número, de menor a mayor', async () => {
      await enA(() => repo.registrar(nuevo({ sourceId: 'a', date: '2027-03-01' })));
      await enA(() => repo.registrar(nuevo({ sourceId: 'b', date: '2025-03-01' })));
      await enA(() => repo.registrar(nuevo({ sourceId: 'c', date: '2027-04-01' })));
      expect(await enA(() => repo.aniosConMovimiento())).toEqual([2025, 2027]);
    });
  });

  describe('aislamiento entre empresas', () => {
    it('la empresa B no ve ni afecta los asientos de A', async () => {
      const a = await enA(() => repo.registrar(nuevo()));
      expect(await en(B, () => repo.buscarPorId(a.id))).toBeNull();
      expect(await en(B, () => repo.listar({ limit: 10 }))).toEqual([]);
      expect(await en(B, () => repo.buscarVivoPorOrigen('sale', 'v1'))).toBeNull();
      expect(await en(B, () => repo.totalesPorCuenta({}))).toEqual([]);
      expect(await en(B, () => repo.totalesPorCuentaYSede('2099-12-31'))).toEqual([]);
      expect(await en(B, () => repo.aniosConMovimiento())).toEqual([]);
      // B no puede marcar como reversado el asiento de A.
      await en(B, () => repo.reversar(a.id, nuevo({ sourceType: 'reversal:sale' })));
      expect((await enA(() => repo.buscarPorId(a.id)))!.reversedBy).toBeNull();
    });
  });

  it('una fecha, un origen o un código de cuenta en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      await expect(repo.registrar(nuevo({ date: '' }))).rejects.toBeInstanceOf(Error);
      await expect(repo.registrar(nuevo({ sourceType: '' }))).rejects.toBeInstanceOf(Error);
      await expect(
        repo.registrar(
          nuevo({
            lines: [
              { accountCode: '', accountName: 'Caja', debit: 1000, credit: 0 },
              { accountCode: '4135', accountName: 'Ventas', debit: 0, credit: 1000 },
            ],
          }),
        ),
      ).rejects.toBeInstanceOf(Error);
      await expect(
        repo.registrar(
          nuevo({
            lines: [
              { accountCode: '1105', accountName: '', debit: 1000, credit: 0 },
              { accountCode: '4135', accountName: 'Ventas', debit: 0, credit: 1000 },
            ],
          }),
        ),
      ).rejects.toBeInstanceOf(Error);
    });
  });
});
