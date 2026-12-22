import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { tipoDeChoque } from '../../domain/consecutivo-unico';
import { DocumentoElectronicoPgRepository } from './documento-electronico.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SEDE = '65f0a0a0a0a0a0a0a0a0a001';
const VENTA = '65f0a0a0a0a0a0a0a0a0a002';
const OTRA_VENTA = '65f0a0a0a0a0a0a0a0a0a003';

let n = 0;
const doc = (extra: Record<string, unknown> = {}) => ({
  type: 'invoice',
  sedeId: SEDE,
  prefix: 'fe',
  number: ++n,
  fullNumber: `FE${n}`,
  issueDate: '2026-12-10',
  issueTime: '10:00:00-05:00',
  emisor: { name: 'Pan', nit: '900123456-7', nitNorm: '900123456' },
  lines: [{ description: 'Pan', qty: 1, unitPrice: 1000, base: 1000, total: 1000 }],
  total: 1000,
  createdByEmail: 'caja@pan.co',
  ...extra,
});

describe('DocumentoElectronicoPgRepository', () => {
  let base: BasePrueba;
  let repo: DocumentoElectronicoPgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);
  const crear = (extra: Record<string, unknown> = {}, e = A) => en(e, () => repo.crear(doc(extra)));

  beforeAll(async () => {
    base = await basePrueba();
    repo = new DocumentoElectronicoPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  // ── Lo que fijaba el spec Mongo: referencias guardadas y filtradas en la misma forma ──

  it('crear guarda venta, venta fiscal, sede, referido, nota de venta y asignaciones; devuelve plano', async () => {
    const r = await crear({
      saleId: VENTA,
      ventaFiscal: VENTA,
      referenceId: OTRA_VENTA,
      notaDeVenta: VENTA,
      asignaciones: [{ referenceId: OTRA_VENTA, saleId: VENTA, refKey: 'k', base: 10 }],
    });
    expect(r).toMatchObject({
      saleId: VENTA,
      ventaFiscal: VENTA,
      sedeId: SEDE,
      referenceId: OTRA_VENTA,
      notaDeVenta: VENTA,
      asignaciones: [{ referenceId: OTRA_VENTA, saleId: VENTA, refKey: 'k', base: 10, taxRate: 0, taxAmount: 0 }],
      prefix: 'FE',
      dianStatus: 'draft',
      formaPago: '1',
      taxableBase: 0,
      ivaTotal: 0,
      discountTotal: 0,
      intentos: 0,
      lines: [{ unitCode: '94', discountAmount: 0, ivaRate: 0, ivaAmount: 0, total: 1000 }],
    });
    expect(r._id).toBe(r.id);
    expect(r).not.toHaveProperty('businessId');
    expect(r).not.toHaveProperty('seq');
    expect(r).not.toHaveProperty('cufe');
    expect(r.createdAt).toBeInstanceOf(Date);
  });

  it('respuestaDian (Mixed) conserva sus fechas como texto; contingencia las revive como Date', async () => {
    const recibidaAt = new Date().toISOString();
    const d = await crear({ respuestaDian: { recibidaAt }, contingencia: { declaradaAt: new Date() } });
    const leido = await en(A, () => repo.buscarPorId(d.id));
    expect(leido?.respuestaDian).toMatchObject({ recibidaAt });
    expect(typeof (leido?.respuestaDian as Record<string, unknown>).recibidaAt).toBe('string');
    expect(leido?.contingencia?.declaradaAt).toBeInstanceOf(Date);
  });

  it('busca por venta, venta fiscal, sede, referido o asignación y adquiriente', async () => {
    const f = await crear({ saleId: VENTA, ventaFiscal: VENTA, adquiriente: { docNumber: '123' } });
    const nc1 = await crear({ type: 'credit_note', referenceId: f.id });
    const nc2 = await crear({
      type: 'credit_note',
      asignaciones: [{ referenceId: f.id, refKey: 'k', base: 1 }],
    });
    await crear({ type: 'credit_note', referenceId: f.id, dianStatus: 'rejected' });
    expect((await en(A, () => repo.buscarDeVenta(VENTA, 'invoice')))?.id).toBe(f.id);
    expect(await en(A, () => repo.buscarDeVenta(VENTA, 'pos'))).toBeNull();
    expect((await en(A, () => repo.buscarDeVentaEntre(VENTA, ['pos', 'invoice'])))?.id).toBe(f.id);
    expect((await en(A, () => repo.ultimoDeVentaEntre(VENTA, ['invoice'])))?.id).toBe(f.id);
    expect((await en(A, () => repo.buscarVigenteDeVenta(VENTA)))?.id).toBe(f.id);
    expect((await en(A, () => repo.listarDeSede(SEDE, 10))).map((d) => d.id)).toEqual(
      expect.arrayContaining([f.id, nc1.id, nc2.id]),
    );
    expect((await en(A, () => repo.notasCreditoVivasDe(f.id))).map((d) => d.id)).toEqual([nc1.id, nc2.id]);
    const facturas = await en(A, () =>
      repo.facturasDelAdquiriente({ sedeId: SEDE, docNumbers: ['123'], desde: '2026-12-01', hasta: '2026-12-31' }),
    );
    expect(facturas.map((d) => d.id)).toEqual([f.id]);
    expect(
      await en(A, () => repo.facturasDelAdquiriente({ sedeId: SEDE, docNumbers: ['123'], desde: '2026-12-11', hasta: '2026-12-31' })),
    ).toEqual([]);
  });

  it('notasRechazadasDe filtra por el referido', async () => {
    const f = await crear();
    await crear({ type: 'debit_note', referenceId: f.id, dianStatus: 'rejected', referenceNumber: 'FE1' });
    await crear({ type: 'debit_note', referenceId: f.id, dianStatus: 'accepted' });
    const r = await en(A, () => repo.notasRechazadasDe([f.id], 5));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ referenceNumber: 'FE1' });
    expect(await en(A, () => repo.notasRechazadasDe([], 5))).toEqual([]);
  });

  it('referenciasDeNotasNoAceptadas: en Postgres cuenta las notas (en Mongo el filtro por cadena daba 0)', async () => {
    const f = await crear({ contingencia: { tipo: '04', declaradaAt: new Date() } });
    await crear({ type: 'credit_note', referenceId: f.id, dianStatus: 'signed' });
    await crear({ type: 'credit_note', referenceId: f.id, dianStatus: 'accepted' });
    expect(await en(A, () => repo.idsDeContingencia([f.id]))).toEqual([f.id]);
    expect(await en(A, () => repo.referenciasDeNotasNoAceptadas([f.id]))).toEqual([f.id]);
  });

  // ── Consecutivos e índices únicos: el 23505 sale como el E11000 que clasifica el servicio ──

  it('consecutivo repetido por (NIT, prefijo, número) → tipoDeChoque "consecutivo"', async () => {
    await crear({ number: 500 });
    const err = await crear({ number: 500, prefix: ' FE ' }).catch((e: unknown) => e);
    expect(tipoDeChoque(err)).toBe('consecutivo');
    // Otro NIT o prefijo con el mismo número sí entra.
    await crear({ number: 500, prefix: 'NC' });
    await crear({ number: 500, emisor: { nit: '800', nitNorm: '800' } });
  });

  it('sin prefijo, dos documentos con el mismo número también chocan (como dos null en Mongo)', async () => {
    await crear({ number: 700, prefix: undefined });
    expect(tipoDeChoque(await crear({ number: 700, prefix: undefined }).catch((e: unknown) => e))).toBe('consecutivo');
  });

  it('venta+tipo, exclusión POS/FEV y origen de nota se clasifican como antes', async () => {
    await crear({ saleId: VENTA, ventaFiscal: VENTA });
    expect(tipoDeChoque(await crear({ saleId: VENTA }).catch((e: unknown) => e))).toBe('venta');
    expect(tipoDeChoque(await crear({ type: 'pos', saleId: VENTA, ventaFiscal: VENTA }).catch((e: unknown) => e))).toBe(
      'exclusion',
    );
    await crear({ type: 'credit_note', origenNota: 'dev:1' });
    expect(tipoDeChoque(await crear({ type: 'credit_note', origenNota: 'dev:1' }).catch((e: unknown) => e))).toBe('venta');
  });

  it('mayorNumeroEmitido: por prefijo y NIT normalizado o NIT viejo; 0 si no hay', async () => {
    await crear({ number: 10 });
    await crear({ number: 12, emisor: { nit: '900123456-7' } });
    await crear({ number: 99, prefix: 'NC' });
    expect(await en(A, () => repo.mayorNumeroEmitido('FE', '900123456', '900123456-7'))).toBe(12);
    expect(await en(A, () => repo.mayorNumeroEmitido('FE', '900123456', undefined))).toBe(10);
    expect(await en(A, () => repo.mayorNumeroEmitido(null, '900123456', undefined))).toBe(0);
  });

  it('el XML de la DIAN no viaja en los listados ni con sinApplicationResponse', async () => {
    const d = await crear({ respuestaDian: { isValid: true, applicationResponse: 'PD94bWw=' } });
    expect((await en(A, () => repo.buscarPorId(d.id)))?.respuestaDian).toEqual({
      isValid: true,
      applicationResponse: 'PD94bWw=',
    });
    expect((await en(A, () => repo.buscarPorId(d.id, { sinApplicationResponse: true })))?.respuestaDian).toEqual({
      isValid: true,
    });
    expect((await en(A, () => repo.listarDeSede(SEDE, 5)))[0]?.respuestaDian).toEqual({ isValid: true });
    expect(await en(A, () => repo.buscarPorId('xyz'))).toBeNull();
  });

  // ── Candados y estados de transmisión ──

  it('tomarBloqueo: de dos llamadas a la vez gana una sola', async () => {
    const d = await crear({ dianStatus: 'signed' });
    const hasta = new Date(Date.now() + 60_000);
    const r = await en(A, () =>
      Promise.all([
        repo.tomarBloqueo(d.id, 'signed', 'b1', hasta, new Date()),
        repo.tomarBloqueo(d.id, 'signed', 'b2', hasta, new Date()),
      ]),
    );
    expect(r.filter(Boolean)).toHaveLength(1);
    expect(r.find(Boolean)?.bloqueoHasta).toEqual(hasta);
    // Vencido: se retoma.
    expect(await en(A, () => repo.tomarBloqueo(d.id, 'signed', 'b3', hasta, new Date(hasta.getTime() + 1)))).not.toBeNull();
  });

  it('escribirConBloqueo: pendiente → enviado → aceptado; el estado viejo ya no escribe', async () => {
    const d = await crear({ dianStatus: 'signed' });
    await en(A, () => repo.tomarBloqueo(d.id, 'signed', 'b', new Date(Date.now() + 60_000), new Date()));
    const enviado = await en(A, () =>
      repo.escribirConBloqueo(d.id, 'signed', 'b', {
        $set: { dianStatus: 'sent', enviadoAt: new Date(), 'respuestaDian.trackId': 't1' },
        $inc: { intentos: 1 },
      }),
    );
    expect(enviado).toMatchObject({ dianStatus: 'sent', intentos: 1, respuestaDian: { trackId: 't1' } });
    const [x, y] = await en(A, () =>
      Promise.all([
        repo.escribirConBloqueo(d.id, 'sent', 'b', {
          $set: { dianStatus: 'accepted', cufe: 'c' },
          $unset: { bloqueoTransmision: '', bloqueoHasta: '' },
        }),
        repo.escribirConBloqueo(d.id, 'sent', 'b', { $set: { dianStatus: 'rejected' } }),
      ]),
    );
    expect([x, y].filter(Boolean)).toHaveLength(1);
    expect(await en(A, () => repo.escribirConBloqueo(d.id, 'signed', 'b', { $set: { dianStatus: 'sent' } }))).toBeNull();
    const final = (x ?? y)!;
    expect(['accepted', 'rejected']).toContain(final.dianStatus);
  });

  it('anotarSinRed respeta el bloqueo; soltarBloqueo solo con el propio', async () => {
    const d = await crear({ dianStatus: 'signed' });
    await en(A, () => repo.anotarSinRed(d.id, 'signed', { motivo: 'gate' }));
    expect((await en(A, () => repo.buscarPorId(d.id)))?.ultimoIntentoSinRed).toEqual({ motivo: 'gate' });
    await en(A, () => repo.tomarBloqueo(d.id, 'signed', 'b', new Date(Date.now() + 60_000), new Date()));
    await en(A, () => repo.anotarSinRed(d.id, 'signed', { motivo: 'otro' }));
    await en(A, () => repo.soltarBloqueo(d.id, 'ajeno'));
    expect((await en(A, () => repo.buscarPorId(d.id)))?.ultimoIntentoSinRed).toEqual({ motivo: 'gate' });
    await en(A, () => repo.soltarBloqueo(d.id, 'b'));
    expect(await en(A, () => repo.buscarPorId(d.id))).not.toHaveProperty('bloqueoTransmision');
  });

  it('candado de notas: un ganador, no mueve updatedAt y se suelta solo con su token', async () => {
    const d = await crear();
    const antes = (await en(A, () => repo.buscarPorId(d.id)))!.updatedAt;
    const ahora = new Date();
    const hasta = new Date(ahora.getTime() + 30_000);
    const r = await en(A, () =>
      Promise.all([repo.tomarCandadoNotas(d.id, 't1', hasta, ahora), repo.tomarCandadoNotas(d.id, 't2', hasta, ahora)]),
    );
    expect(r.filter(Boolean)).toHaveLength(1);
    const leido = (await en(A, () => repo.buscarPorId(d.id)))!;
    expect(leido.updatedAt).toEqual(antes);
    expect(leido.candadoNotas?.hasta).toEqual(hasta);
    const dueno = leido.candadoNotas!.token;
    expect(await en(A, () => repo.soltarCandadoNotas(d.id, 'nadie'))).toBe(false);
    expect(await en(A, () => repo.soltarCandadoNotas(d.id, dueno))).toBe(true);
    // Vencido: se puede volver a tomar.
    await en(A, () => repo.tomarCandadoNotas(d.id, 't3', new Date(ahora.getTime() - 1), ahora));
    expect(await en(A, () => repo.tomarCandadoNotas(d.id, 't4', hasta, ahora))).toBe(true);
  });

  it('liberarOrigenRechazado: solo si sigue rechazada y con esa llave', async () => {
    const nota = await crear({ type: 'credit_note', origenNota: 'dev:9', dianStatus: 'rejected' });
    await en(A, () => repo.liberarOrigenRechazado(nota.id, 'dev:9', 'dev:9:rechazada'));
    expect(await en(A, () => repo.buscarPorOrigenNota('dev:9'))).toBeNull();
    expect((await en(A, () => repo.buscarPorOrigenNota('dev:9:rechazada')))?.id).toBe(nota.id);
  });

  it('notas pendientes y abiertas de un documento', async () => {
    const f = await crear();
    const n1 = await crear({ type: 'credit_note', referenceId: f.id, dianStatus: 'draft' });
    await crear({ type: 'debit_note', referenceId: f.id, dianStatus: 'accepted' });
    const n3 = await crear({ type: 'debit_note', referenceId: f.id, dianStatus: 'sent' });
    expect((await en(A, () => repo.notasPendientesDe(f.id))).map((d) => d.id)).toEqual([n1.id, n3.id]);
    expect(await en(A, () => repo.contarNotasAbiertasDe(f.id))).toBe(2);
  });

  // ── Colas ──

  it('colaReconsulta: sent en reposo y notas firmadas con XML; los nunca reconsultados primero', async () => {
    const ahora = new Date();
    const viejo = new Date(ahora.getTime() - 60 * 60_000);
    const s1 = await crear({ dianStatus: 'sent', enviadoAt: viejo });
    const s2 = await crear({ dianStatus: 'sent', enviadoAt: viejo });
    await crear({ dianStatus: 'sent', enviadoAt: ahora }); // aún en reposo
    await crear({ dianStatus: 'sent', enviadoAt: viejo, bloqueoTransmision: 'x', bloqueoHasta: new Date(ahora.getTime() + 60_000) });
    await en(A, () => repo.marcarReconsultado(s1.id));
    const nota = await crear({ type: 'credit_note', dianStatus: 'signed', xmlPath: 'x.xml' });
    await crear({ type: 'credit_note', dianStatus: 'signed', xmlPath: '' });
    await base.db.execute(sql.raw(`update app.electronic_documents set updated_at = now() - interval '1 hour' where id = '${nota.id}'`));
    const cola = await en(A, () => repo.colaReconsulta(ahora, ['credit_note', 'debit_note'], 10));
    // Sin reconsultar, primero la nota (sin `enviadoAt`: nulos primero, como Mongo).
    expect(cola.map((c) => c.id)).toEqual([nota.id, s2.id, s1.id]);
    expect(cola[2]!.reconsultadoAt).toBeInstanceOf(Date);
  });

  it('notasDraftColgadas: notas en draft pasado el reposo, con su referencia', async () => {
    const f = await crear();
    const nota = await crear({ type: 'debit_note', dianStatus: 'draft', referenceId: f.id });
    await crear({ dianStatus: 'draft' });
    const despues = new Date(Date.now() + 60 * 60_000);
    expect(await en(A, () => repo.notasDraftColgadas(despues, 5))).toEqual([
      { id: nota.id, reconsultadoAt: undefined, referenceId: f.id },
    ]);
    expect(await en(A, () => repo.contarNotasDraftAntesDe(despues))).toBe(1);
    expect(await en(A, () => repo.numerosNotasDraftAntesDe(despues, 5))).toEqual([nota.fullNumber]);
  });

  it('contingencia: cola, resumen, cierre y abiertas con sus fechas como Date', async () => {
    const declarada = new Date('2026-12-10T15:00:00.000Z');
    const d = await crear({ dianStatus: 'contingency', contingencia: { tipo: '04', declaradaAt: declarada } });
    await crear({ dianStatus: 'contingency', contingencia: { tipo: '03', declaradaAt: new Date() } });
    expect((await en(A, () => repo.colaContingencia(new Date(), 5)))[0]).toBe(d.id);
    expect(await en(A, () => repo.contarContingenciasAbiertas())).toBe(2);
    const abiertas = await en(A, () => repo.contingenciasAbiertas(5));
    expect(abiertas[0]).toMatchObject({ id: d.id, dianStatus: 'contingency', contingencia: { tipo: '04', declaradaAt: declarada } });
    expect(await en(A, () => repo.contingenciaDe(d.id))).toEqual({ _id: d.id, contingencia: { tipo: '04', declaradaAt: declarada } });
    expect(await en(A, () => repo.resumenDe(d.id))).toMatchObject({ dianStatus: 'contingency', fullNumber: d.fullNumber });
    // Solo se cierra si está aceptado.
    await en(A, () => repo.cerrarContingencia(d.id, new Date()));
    expect(await en(A, () => repo.contarContingenciasAbiertas())).toBe(2);
    await base.db.execute(sql.raw(`update app.electronic_documents set dian_status = 'accepted' where id = '${d.id}'`));
    const cerrada = new Date('2026-12-11T00:00:00.000Z');
    await en(A, () => repo.cerrarContingencia(d.id, cerrada));
    expect(await en(A, () => repo.contarContingenciasAbiertas())).toBe(1);
    expect((await en(A, () => repo.buscarPorId(d.id)))?.contingencia).toEqual({ tipo: '04', declaradaAt: declarada, cerradaAt: cerrada });
  });

  // ── Entrega y correo ──

  it('reserva de entrega de la 04: sin reserva previa una sola vez; con la vista, solo si coincide', async () => {
    const d = await crear({ dianStatus: 'contingency', contingencia: { tipo: '04', declaradaAt: new Date() } });
    const t1 = new Date('2026-12-10T10:00:00.000Z');
    const r = await en(A, () =>
      Promise.all([repo.reservarEntregaContingencia(d.id, undefined, t1), repo.reservarEntregaContingencia(d.id, undefined, t1)]),
    );
    expect(r.filter(Boolean)).toHaveLength(1);
    const vista = (await en(A, () => repo.buscarPorId(d.id)))!.entregaContingencia!.reservadaAt as Date;
    expect(vista).toEqual(t1);
    const t2 = new Date('2026-12-10T11:00:00.000Z');
    expect(await en(A, () => repo.reservarEntregaContingencia(d.id, new Date('2020-01-01'), t2))).toBe(false);
    expect(await en(A, () => repo.reservarEntregaContingencia(d.id, vista, t2))).toBe(true);
    await en(A, () => repo.marcarArchivosContingencia(d.id, { 'entregaContingencia.archivosAt': new Date(), pdfPath: 'p.pdf' }));
    expect(await en(A, () => repo.reservarEntregaContingencia(d.id, t2, new Date()))).toBe(false);
    expect((await en(A, () => repo.buscarPorId(d.id)))?.pdfPath).toBe('p.pdf');
  });

  it('correo de la 04: reserva condicionada al correoAt visto y cuenta intentos', async () => {
    const d = await crear({ dianStatus: 'contingency' });
    const t1 = new Date('2026-12-10T10:00:00.000Z');
    expect(await en(A, () => repo.reservarCorreoContingencia(d.id, undefined, t1))).toBe(true);
    expect(await en(A, () => repo.reservarCorreoContingencia(d.id, undefined, t1))).toBe(false);
    expect(await en(A, () => repo.reservarCorreoContingencia(d.id, t1, new Date()))).toBe(true);
    await en(A, () => repo.marcarCorreoContingencia(d.id, 'ambiguo'));
    const ec = (await en(A, () => repo.buscarPorId(d.id)))!.entregaContingencia!;
    expect(ec).toMatchObject({ correoIntentos: 2, correoEnviado: 'ambiguo' });
    expect(await en(A, () => repo.reservarCorreoContingencia(d.id, ec.correoAt as Date, new Date()))).toBe(false);
  });

  it('envío de correo: aceptado, bajo el tope y pasada la espera; devolver resta uno', async () => {
    const d = await crear({ dianStatus: 'accepted' });
    const ahora = new Date();
    expect(await en(A, () => repo.reservarEnvioCorreo(d.id, ahora, 2, 60_000))).toBe(true);
    expect(await en(A, () => repo.reservarEnvioCorreo(d.id, ahora, 2, 60_000))).toBe(false); // espera
    const luego = new Date(ahora.getTime() + 120_000);
    expect(await en(A, () => repo.reservarEnvioCorreo(d.id, luego, 2, 60_000))).toBe(true);
    expect(await en(A, () => repo.reservarEnvioCorreo(d.id, new Date(luego.getTime() + 120_000), 2, 60_000))).toBe(false); // tope
    await en(A, () => repo.devolverEnvioCorreo(d.id));
    await en(A, () => repo.anotarCorreoEnviado(d.id, { ultimoPara: 'a@b.co', personalizado: false, ultimoId: null }));
    await en(A, () => repo.marcarEntrega(d.id, { pdfPath: 'f.pdf', entregaDian: { enviadaAt: luego } }));
    const leido = (await en(A, () => repo.buscarPorId(d.id)))!;
    expect(leido.correoEntrega).toEqual({ envios: 1, ultimoAt: luego, ultimoPara: 'a@b.co', personalizado: false, ultimoId: null });
    expect(leido.entregaDian).toEqual({ enviadaAt: luego });
  });

  it('aislamiento: B no ve, no bloquea ni modifica documentos de A, y puede repetir su consecutivo', async () => {
    const d = await crear({ number: 1000, saleId: VENTA, dianStatus: 'signed' });
    expect(await en(B, () => repo.buscarPorId(d.id))).toBeNull();
    expect(await en(B, () => repo.buscarDeVenta(VENTA, 'invoice'))).toBeNull();
    expect(await en(B, () => repo.listarDeSede(SEDE, 10))).toEqual([]);
    expect(await en(B, () => repo.tomarBloqueo(d.id, 'signed', 'b', new Date(Date.now() + 1000), new Date()))).toBeNull();
    expect(await en(B, () => repo.tomarCandadoNotas(d.id, 't', new Date(Date.now() + 1000), new Date()))).toBe(false);
    expect(await en(B, () => repo.mayorNumeroEmitido('FE', '900123456', undefined))).toBe(0);
    await en(B, () => repo.marcarReconsultado(d.id));
    expect(await en(A, () => repo.buscarPorId(d.id))).not.toHaveProperty('reconsultadoAt');
    await expect(crear({ number: 1000, saleId: VENTA }, B)).resolves.toMatchObject({ number: 1000 });
  });
});
