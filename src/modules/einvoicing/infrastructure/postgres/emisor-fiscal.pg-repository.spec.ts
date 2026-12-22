import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { EmisorFiscalPgRepository } from './emisor-fiscal.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SECRETO = { iv: 'aXY=', tag: 'dGFn', data: 'ZGF0YQ==', v: 1 };

describe('EmisorFiscalPgRepository', () => {
  let base: BasePrueba;
  let repo: EmisorFiscalPgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);
  const crear = (e = A, nitNorm = '900123456') =>
    en(e, () => repo.crear({ nit: ` ${nitNorm}-7 `, nitNorm, razonSocial: ' Panadería ', emailFacturacion: ' FE@Pan.CO ' }));

  beforeAll(async () => {
    base = await basePrueba();
    repo = new EmisorFiscalPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('crear: recorta textos, baja el correo y pone los valores por defecto de Mongoose', async () => {
    const e = await crear();
    expect(e).toMatchObject({
      nit: '900123456-7',
      nitNorm: '900123456',
      razonSocial: 'Panadería',
      emailFacturacion: 'fe@pan.co',
      tipoAmbiente: '2',
      habilitado: false,
      habilitadoNomina: false,
    });
    expect(e._id).toBe(e.id);
    expect(e).not.toHaveProperty('businessId');
    expect(e).not.toHaveProperty('facturaPin');
    expect(await en(A, () => repo.buscarPorNit('900123456'))).toMatchObject({ id: e.id });
  });

  it('crear: un NIT repetido choca con la forma del E11000 (code 11000, keyPattern nitNorm)', async () => {
    await crear();
    await expect(crear()).rejects.toMatchObject({ code: 11000, keyPattern: { nitNorm: 1 } });
  });

  it('nit vacío se rechaza, como el required de Mongoose', async () => {
    await expect(en(A, () => repo.crear({ nit: '  ', nitNorm: '1' }))).rejects.toThrow();
  });

  it('buscarPorId: los secretos solo vienen con conSecretos; id inválido da null', async () => {
    const e = await crear();
    await en(A, () => repo.actualizar(e.id, { facturaPin: SECRETO, certPasswordCifrada: SECRETO }));
    const sin = await en(A, () => repo.buscarPorId(e.id));
    expect(sin).not.toHaveProperty('facturaPin');
    expect(sin).not.toHaveProperty('certPasswordCifrada');
    const con = await en(A, () => repo.buscarPorId(e.id, { conSecretos: true }));
    expect(con?.facturaPin).toEqual(SECRETO);
    expect(con?.certPasswordCifrada).toEqual(SECRETO);
    expect(await en(A, () => repo.buscarPorId('no-es-id'))).toBeNull();
  });

  it('actualizar: pone y quita en una escritura; sin cambios no escribe', async () => {
    const e = await crear();
    await en(A, () => repo.actualizar(e.id, { ciudad: ' Medellín ', facturaTestSetId: 'set-1' }));
    await en(A, () => repo.actualizar(e.id, {}, ['ciudad']));
    await en(A, () => repo.actualizar(e.id, {}));
    const leido = await en(A, () => repo.buscarPorId(e.id));
    expect(leido).not.toHaveProperty('ciudad');
    expect(leido?.facturaTestSetId).toBe('set-1');
  });

  it('marcarSetAprobado: solo si sigue en habilitación (ambiente 2)', async () => {
    const e = await crear();
    const ahora = new Date('2026-12-01T00:00:00.000Z');
    await en(A, () => repo.marcarSetAprobado(e.id, { facturaSetAprobadoAt: ahora }));
    expect((await en(A, () => repo.buscarPorId(e.id)))?.facturaSetAprobadoAt).toEqual(ahora);
    await en(A, () => repo.actualizar(e.id, { tipoAmbiente: '1' }));
    await en(A, () => repo.marcarSetAprobado(e.id, { posSetAprobadoAt: ahora }));
    expect(await en(A, () => repo.buscarPorId(e.id))).not.toHaveProperty('posSetAprobadoAt');
  });

  it('contarQueEmiten: habilitados o con TestSetId no vacío', async () => {
    const a = await crear(A, '1');
    const b = await crear(A, '2');
    const c = await crear(A, '3');
    await crear(A, '4');
    await en(A, () => repo.actualizar(a.id, { habilitado: true }));
    await en(A, () => repo.actualizar(b.id, { facturaTestSetId: 'x' }));
    await en(A, () => repo.actualizar(c.id, { facturaTestSetId: '' }));
    expect(await en(A, () => repo.contarQueEmiten())).toBe(2);
  });

  it('reemplazarCertificado: condicionado al certificado visto; de dos a la vez gana uno', async () => {
    const e = await crear();
    const [r1, r2] = await en(A, () =>
      Promise.all([
        repo.reemplazarCertificado(e.id, null, { certPath: 'c/1.p12' }, []),
        repo.reemplazarCertificado(e.id, null, { certPath: 'c/2.p12' }, []),
      ]),
    );
    expect([r1, r2].filter(Boolean)).toHaveLength(1);
    const vigente = await en(A, () => repo.certPathDe(e.id));
    expect(['c/1.p12', 'c/2.p12']).toContain(vigente);
    expect(await en(A, () => repo.reemplazarCertificado(e.id, vigente!, { certPath: 'c/3.p12' }, ['certAviso']))).toBe(true);
    expect(await en(A, () => repo.certPathDe(e.id))).toBe('c/3.p12');
  });

  it('marcarAvisoCertificado y listarConCertificado', async () => {
    const e = await crear(A, '1');
    await crear(A, '2');
    const vence = new Date('2027-01-01T00:00:00.000Z');
    await en(A, () => repo.actualizar(e.id, { certPath: 'c/1.p12', certVenceAt: vence }));
    await en(A, () => repo.marcarAvisoCertificado(e.id, 'por-vencer', new Date()));
    expect(await en(A, () => repo.listarConCertificado())).toEqual([{ id: e.id, certVenceAt: vence, certAviso: 'por-vencer' }]);
    await en(A, () => repo.marcarAvisoCertificado(e.id, null, new Date()));
    const leido = await en(A, () => repo.buscarPorId(e.id));
    expect(leido).not.toHaveProperty('certAviso');
    expect(leido).not.toHaveProperty('certAvisoAt');
  });

  it('aislamiento: B no ve ni modifica el emisor de A, y puede tener el mismo NIT', async () => {
    const e = await crear(A);
    expect(await en(B, () => repo.buscarPorId(e.id))).toBeNull();
    expect(await en(B, () => repo.buscarPorNit('900123456'))).toBeNull();
    await en(B, () => repo.actualizar(e.id, { ciudad: 'Cali' }));
    expect(await en(B, () => repo.reemplazarCertificado(e.id, null, { certPath: 'x' }, []))).toBe(false);
    expect(await en(A, () => repo.buscarPorId(e.id))).not.toHaveProperty('ciudad');
    await expect(crear(B)).resolves.toMatchObject({ nitNorm: '900123456' });
  });
});
