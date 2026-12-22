import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { DocumentoNominaPgRepository } from './documento-nomina.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SEDE = '65f0a0a0a0a0a0a0a0a0a001';
const EMP = '65f0a0a0a0a0a0a0a0a0a0e1';

let n = 0;
const doc = (extra: Record<string, unknown> = {}) => ({
  sedeId: SEDE,
  emisor: { name: 'Pan', nit: '900123456-7', nitNorm: '900123456' },
  empleado: { docType: '13', docNumber: '1001', name: 'Ana' },
  periodo: '2026-11',
  tipoXml: '102',
  prefix: 'ne',
  number: ++n,
  fullNumber: `NE${n}`,
  issueDate: '2026-12-01',
  issueTime: '10:00:00-05:00',
  tipoAmbiente: '2',
  cune: `cune-${n}`,
  createdByEmail: 'rrhh@pan.co',
  ...extra,
});

describe('DocumentoNominaPgRepository', () => {
  let base: BasePrueba;
  let repo: DocumentoNominaPgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);
  const crear = (extra: Record<string, unknown> = {}, e = A) => en(e, () => repo.crear(doc(extra)));

  beforeAll(async () => {
    base = await basePrueba();
    repo = new DocumentoNominaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  // ── Lo que fijaba el spec Mongo ──

  it('crear guarda sede, empleado, predecesor y raíz como cadena; devuelve plano', async () => {
    const raiz = await crear();
    const r = await crear({
      tipoXml: '103',
      tipoNota: 1,
      empleado: { employeeId: EMP, docNumber: '1' },
      predecesor: { documentId: raiz.id, cune: raiz.cune },
      raizId: raiz.id,
      ocupaPredecesor: true,
    });
    expect(r).toMatchObject({
      sedeId: SEDE,
      empleado: { employeeId: EMP, docNumber: '1' },
      predecesor: { documentId: raiz.id, cune: raiz.cune },
      raizId: raiz.id,
      prefix: 'NE',
      vigente: true,
      dianStatus: 'draft',
      intentos: 0,
    });
    expect(r._id).toBe(r.id);
    expect(r).not.toHaveProperty('businessId');
    expect(r).not.toHaveProperty('superado');
  });

  it('filtra y vincula el empleado, la raíz y las sedes', async () => {
    const d = await crear({ dianStatus: 'accepted' });
    await en(A, () => repo.vincularEmpleado(d.id, EMP));
    await en(A, () => repo.vincularEmpleado(d.id, '65f0a0a0a0a0a0a0a0a0a0e2')); // ya tenía: no cambia
    expect((await en(A, () => repo.buscarPorId(d.id)))?.empleado.employeeId).toBe(EMP);
    expect((await en(A, () => repo.aceptadosDeEmpleado(EMP, '900123456', '2026-11'))).map((x) => x.id)).toEqual([d.id]);
    expect(await en(A, () => repo.hayAceptadoVigente(EMP, '2026-11'))).toBe(true);
    expect((await en(A, () => repo.listarDelPeriodo('900123456', '2026-11', [SEDE]))).map((x) => x.id)).toEqual([d.id]);
    await en(A, () => repo.cerrarCadena(d.id));
    expect(await en(A, () => repo.buscarPorId(d.id))).toMatchObject({ vigente: false, superado: true });
    expect(await en(A, () => repo.hayAceptadoVigente(EMP, '2026-11'))).toBe(false);
  });

  it('aceptadosDeEmpleado con un id que no es válido no consulta', async () => {
    expect(await en(A, () => repo.aceptadosDeEmpleado('e1', '900', '2026-10'))).toEqual([]);
  });

  // ── Índices únicos: el 23505 sale con la forma del E11000 que lee el servicio ──

  it('consecutivo, 102 vigente y 103 por predecesor chocan con code 11000 y su llave', async () => {
    const d = await crear({ number: 50 });
    await expect(crear({ number: 50, empleado: { docNumber: '2' } })).rejects.toMatchObject({
      code: 11000,
      keyPattern: { number: 1 },
    });
    await expect(crear()).rejects.toMatchObject({ code: 11000, keyPattern: { 'empleado.docNumber': 1 } });
    await crear({ tipoXml: '103', tipoNota: 1, predecesor: { cune: d.cune }, ocupaPredecesor: true });
    const err = await crear({ tipoXml: '103', tipoNota: 2, predecesor: { cune: d.cune }, ocupaPredecesor: true }).catch(
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ code: 11000, keyPattern: { 'predecesor.cune': 1 } });
    expect((err as Error).message).toContain('nomina_103_un_ajuste_por_predecesor');
    // Un 102 que ya no es vigente libera el mes.
    await en(A, () => repo.cerrarCadena(d.id));
    await expect(crear()).resolves.toMatchObject({ vigente: true });
  });

  it('buscarPorIdentidad, buscarPorCune y ajusteQueOcupa', async () => {
    const d = await crear();
    const aj = await crear({ tipoXml: '103', tipoNota: 2, predecesor: { cune: d.cune }, ocupaPredecesor: true });
    expect(
      (await en(A, () =>
        repo.buscarPorIdentidad({ clase: 'individual', tipoXml: '102', nitNorm: '900123456', periodo: '2026-11', docNumber: '1001' }),
      ))?.id,
    ).toBe(d.id);
    expect(
      (await en(A, () =>
        repo.buscarPorIdentidad({ clase: 'ajuste', tipoXml: '103', nitNorm: '900123456', predecesorCune: d.cune, tipoNota: 2 }),
      ))?.id,
    ).toBe(aj.id);
    expect(
      await en(A, () =>
        repo.buscarPorIdentidad({ clase: 'ajuste', tipoXml: '103', nitNorm: '900123456', predecesorCune: d.cune, tipoNota: 1 }),
      ),
    ).toBeNull();
    expect((await en(A, () => repo.buscarPorCune('900123456', d.cune)))?.id).toBe(d.id);
    expect((await en(A, () => repo.ajusteQueOcupa('900123456', d.cune)))?.id).toBe(aj.id);
  });

  // ── Candados y veredicto ──

  it('un update que vuelve a ocupar el predecesor sale como E11000 (el servicio responde 409)', async () => {
    const d = await crear({ number: 70 });
    await crear({ number: 71, tipoXml: '103', tipoNota: 1, predecesor: { cune: d.cune }, ocupaPredecesor: true });
    const otro = await crear({ number: 72, tipoXml: '103', tipoNota: 2, predecesor: { cune: d.cune }, dianStatus: 'signed' });
    const hasta = new Date(Date.now() + 60_000);
    const b = (await en(A, () => repo.tomarBloqueo(otro.id, 'signed', 'b1', hasta, new Date())))!.bloqueoTransmision!;
    const err = await en(A, () =>
      repo.escribirConBloqueo(otro.id, 'signed', b, { $set: { ocupaPredecesor: true } }),
    ).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 11000, keyPattern: { 'predecesor.cune': 1 } });
  });

  it('tomarBloqueo y aplicarVeredicto: de dos llamadas a la vez gana una', async () => {
    const d = await crear({ dianStatus: 'signed' });
    const hasta = new Date(Date.now() + 60_000);
    const r = await en(A, () =>
      Promise.all([
        repo.tomarBloqueo(d.id, 'signed', 'b1', hasta, new Date()),
        repo.tomarBloqueo(d.id, 'signed', 'b2', hasta, new Date()),
      ]),
    );
    expect(r.filter(Boolean)).toHaveLength(1);
    const b = r.find(Boolean)!.bloqueoTransmision!;
    const enviado = await en(A, () =>
      repo.escribirConBloqueo(d.id, 'signed', b, { $set: { dianStatus: 'sent', enviadoAt: new Date() }, $inc: { intentos: 1 } }),
    );
    expect(enviado).toMatchObject({ dianStatus: 'sent', intentos: 1 });
    const v = await en(A, () =>
      Promise.all([
        repo.aplicarVeredicto(d.id, b, { $set: { dianStatus: 'accepted' }, $unset: { bloqueoTransmision: '', bloqueoHasta: '' } }),
        repo.aplicarVeredicto(d.id, undefined, { $set: { dianStatus: 'rejected', rechazoMotivo: 'x' } }),
      ]),
    );
    expect(v.filter(Boolean)).toHaveLength(1);
    expect(await en(A, () => repo.aplicarVeredicto(d.id, undefined, { $set: { dianStatus: 'rejected' } }))).toBeNull();
  });

  it('anotarSinRed, soltarBloqueo y quitarPendienteCierre', async () => {
    const d = await crear({ pendienteCierrePredecesor: true });
    await en(A, () => repo.anotarSinRed(d.id, 'draft', { motivo: 'sin credenciales' }));
    await en(A, () => repo.tomarBloqueo(d.id, 'draft', 'b', new Date(Date.now() + 60_000), new Date()));
    await en(A, () => repo.anotarSinRed(d.id, 'draft', { motivo: 'otro' }));
    await en(A, () => repo.soltarBloqueo(d.id, 'b'));
    await en(A, () => repo.quitarPendienteCierre(d.id));
    const leido = (await en(A, () => repo.buscarPorId(d.id)))!;
    expect(leido.ultimoIntentoSinRed).toEqual({ motivo: 'sin credenciales' });
    expect(leido).not.toHaveProperty('bloqueoTransmision');
    expect(leido).not.toHaveProperty('pendienteCierrePredecesor');
  });

  it('superarPredecesor: el 102 sigue vigente; un 103 deja de serlo', async () => {
    const raiz = await crear({ dianStatus: 'accepted' });
    const aj = await crear({ tipoXml: '103', tipoNota: 1, predecesor: { cune: raiz.cune }, raizId: raiz.id, dianStatus: 'accepted' });
    await en(A, () => repo.superarPredecesor(raiz.id));
    expect(await en(A, () => repo.buscarPorId(raiz.id))).toMatchObject({ superado: true, vigente: true });
    expect((await en(A, () => repo.cabezaDeCadena(raiz.id)))?.id).toBe(aj.id);
    await en(A, () => repo.superarPredecesor(aj.id));
    expect(await en(A, () => repo.buscarPorId(aj.id))).toMatchObject({ superado: true, vigente: false });
    expect(await en(A, () => repo.cabezaDeCadena(raiz.id))).toBeNull();
  });

  it('listarDelPeriodo ordena por documento del trabajador; vigentes102 filtra', async () => {
    const b = await crear({ empleado: { docNumber: '20' } });
    const a = await crear({ empleado: { docNumber: '10' } });
    await crear({ empleado: { docNumber: '30' }, sedeId: '65f0a0a0a0a0a0a0a0a0a0ff' });
    expect((await en(A, () => repo.listarDelPeriodo('900123456', '2026-11', [SEDE]))).map((d) => d.id)).toEqual([a.id, b.id]);
    expect(
      (await en(A, () => repo.vigentes102({ nitNorm: '900123456', periodo: '2026-11', sedeIds: [SEDE], docNumbers: ['20'] }))).map(
        (d) => d.id,
      ),
    ).toEqual([b.id]);
  });

  it('colaReconsulta: enviados en reposo y firmados con XML, sin los bloqueados', async () => {
    const ahora = new Date();
    const viejo = new Date(ahora.getTime() - 60 * 60_000);
    const s = await crear({ dianStatus: 'sent', enviadoAt: viejo });
    await crear({ dianStatus: 'sent', enviadoAt: ahora, empleado: { docNumber: '2' } });
    const f = await crear({ dianStatus: 'signed', xmlPath: 'n.xml', empleado: { docNumber: '3' } });
    await base.db.execute(sql.raw(`update app.payroll_e_documents set updated_at = now() - interval '1 hour' where id = '${f.id}'`));
    await en(A, () => repo.marcarReconsultado(s.id));
    expect(await en(A, () => repo.colaReconsulta(ahora, 10))).toEqual([{ id: f.id }, { id: s.id }]);
  });

  it('aislamiento: B no ve, no bloquea ni modifica documentos de A, y puede repetir su consecutivo', async () => {
    const d = await crear({ number: 900, dianStatus: 'signed', empleado: { employeeId: EMP, docNumber: '1001' } });
    expect(await en(B, () => repo.buscarPorId(d.id))).toBeNull();
    expect(await en(B, () => repo.buscarPorCune('900123456', d.cune))).toBeNull();
    expect(await en(B, () => repo.tomarBloqueo(d.id, 'signed', 'b', new Date(Date.now() + 1000), new Date()))).toBeNull();
    await en(B, () => repo.cerrarCadena(d.id));
    expect(await en(A, () => repo.buscarPorId(d.id))).toMatchObject({ vigente: true });
    await expect(crear({ number: 900 }, B)).resolves.toMatchObject({ number: 900 });
  });
});
