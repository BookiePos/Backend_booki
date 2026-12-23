import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { SedeCodigoDuplicadoError } from '../../domain/sede';
import { SedePgRepository } from './sede.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const ID = '68b0f3c2a1d4e5f6a7b8c9d0';
const ID2 = '68b0f3c2a1d4e5f6a7b8c9d1';
const ID3 = '68b0f3c2a1d4e5f6a7b8c9d2';
const EMISOR = '68b0f3c2a1d4e5f6a7b8c9e0';

const claves = {
  numero: '1',
  claveTecnica: 'EN-CLARO', // secretos-ok
  claveTecnicaCifrada: { iv: 'i', tag: 't', data: 'd', v: 1 },
  tieneClaveTecnica: true,
};

describe('SedePgRepository', () => {
  let base: BasePrueba;
  let repo: SedePgRepository;
  const en = <T>(empresa: string, fn: () => Promise<T>) =>
    TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
  const enA = <T>(fn: () => Promise<T>) => en(A, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new SedePgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('buscarPorId: id inválido o inexistente es null', async () => {
    await enA(async () => {
      expect(await repo.buscarPorId('no-es-un-id')).toBeNull();
      expect(await repo.buscarPorId(ID)).toBeNull();
    });
  });

  it('buscarPorId: entrega objeto plano con id string y SIN la clave técnica', async () => {
    const sede = await enA(async () => {
      await repo.crear(ID, {
        id: ID,
        code: 'C1',
        name: 'Centro',
        emisorId: EMISOR,
        resolucionFe: { ...claves, fechaResolucion: new Date('2026-01-02T00:00:00Z') },
        resolucionesFe: [claves],
      });
      return repo.buscarPorId(ID);
    });
    expect(sede).toMatchObject({ id: ID, _id: ID, emisorId: EMISOR, name: 'Centro', active: true });
    expect(sede!.resolucionFe).toEqual({
      numero: '1',
      tieneClaveTecnica: true,
      tipoDocumento: 'invoice',
      fechaResolucion: new Date('2026-01-02T00:00:00Z'),
    });
    expect(sede!.resolucionesFe![0]).not.toHaveProperty('claveTecnicaCifrada');
    expect(JSON.stringify(sede)).not.toContain('EN-CLARO');
  });

  it('buscarPorId con claves: las conserva legibles pero no enumerables', async () => {
    const sede = await enA(async () => {
      await repo.crear(ID, { id: ID, code: 'C1', name: 'Centro', resolucionFe: claves });
      return repo.buscarPorId(ID, { conClaves: true });
    });
    expect(sede!.resolucionFe!.claveTecnicaCifrada).toEqual(claves.claveTecnicaCifrada);
    expect(sede!.resolucionFe!.claveTecnica).toBe('EN-CLARO');
    expect(JSON.stringify(sede)).not.toContain('EN-CLARO');
    expect({ ...sede!.resolucionFe }).not.toHaveProperty('claveTecnicaCifrada');
  });

  it('listar: por código, sin la imagen del QR (buscarPorId sí la trae) y con el alcance', async () => {
    await enA(async () => {
      await repo.crear(ID, {
        id: ID,
        code: 'B',
        name: 'Beta',
        cobroDigital: { qrLlave: ' @llave ', qrImagen: 'data:image/png;base64,xxx' },
      });
      await repo.crear(ID2, { id: ID2, code: 'A', name: 'Alfa' });
      const todas = await repo.listar();
      expect(todas.map((s) => s.code)).toEqual(['A', 'B']);
      expect(todas[1]!.cobroDigital).toEqual({ qrLlave: '@llave', conImagen: false });
      expect(await repo.listar([ID])).toHaveLength(1);
      expect(await repo.listar([])).toEqual([]);
      expect(await repo.listar(null)).toHaveLength(2);
      expect((await repo.buscarPorId(ID))!.cobroDigital!.qrImagen).toBe('data:image/png;base64,xxx');
    });
  });

  it('contar y contarActivas: lo no marcado inactivo es activo', async () => {
    await enA(async () => {
      await repo.crear(ID, { id: ID, code: 'A', name: 'A' });
      await repo.crear(ID2, { id: ID2, code: 'B', name: 'B', active: false });
      expect(await repo.contar()).toBe(2);
      expect(await repo.contarActivas()).toBe(1);
    });
  });

  it('listarParaChequeoFiscal y listarConNitSalvo: excluye la sede, exige NIT y devuelve ids string', async () => {
    await enA(async () => {
      await repo.crear(ID, { id: ID, code: 'A', name: 'Sur', nit: '800', franquicia: true });
      await repo.crear(ID2, { id: ID2, code: 'B', name: 'Norte', nit: '900' });
      await repo.crear(ID3, { id: ID3, code: 'C', name: 'SinNit' });
      expect(await repo.listarConNitSalvo(ID)).toEqual([{ id: ID2, name: 'Norte', nit: '900' }]);
      expect(await repo.listarParaChequeoFiscal([ID])).toEqual([{ id: ID, name: 'Sur', franquicia: true }]);
    });
  });

  it('enlazarEmisor e idsDelEmisor', async () => {
    await enA(async () => {
      await repo.crear(ID, { id: ID, code: 'A', name: 'A' });
      await repo.enlazarEmisor(ID, EMISOR);
      expect(await repo.idsDelEmisor(EMISOR)).toEqual([ID]);
      expect(await repo.idsDelEmisor(ID2)).toEqual([]);
    });
  });

  it('crear: normaliza como el esquema y traduce el índice único a un error de dominio', async () => {
    await enA(async () => {
      const sede = await repo.crear(ID, { id: ID, code: ' N ', name: 'Norte', emailFacturacion: ' A@B.CO ' });
      expect(sede).toMatchObject({ id: ID, code: 'N', emailFacturacion: 'a@b.co' });
      await expect(repo.crear(ID2, { id: ID2, code: 'N', name: 'Otra' })).rejects.toBeInstanceOf(
        SedeCodigoDuplicadoError,
      );
    });
    // El mismo código en otra empresa sí es válido.
    await en(B, async () => {
      await expect(repo.crear(ID2, { id: ID2, code: 'N', name: 'Otra' })).resolves.toMatchObject({ code: 'N' });
    });
  });

  it('guardar: aplica cada campo (undefined borra), no toca lo demás y traduce el duplicado', async () => {
    await enA(async () => {
      await repo.crear(ID, { id: ID, code: 'A', name: 'Vieja', address: 'Calle 1', nit: '900' });
      await repo.crear(ID2, { id: ID2, code: 'B', name: 'Otra' });
      const r = await repo.guardar(ID, { name: 'Nueva', address: undefined, puntosVenta: [{ placa: ' P1 ' }] });
      expect(r).toMatchObject({ id: ID, name: 'Nueva', nit: '900', puntosVenta: [{ placa: 'P1' }] });
      expect(r).not.toHaveProperty('address');
      expect(await repo.guardar(ID, {})).toMatchObject({ name: 'Nueva' });
      await expect(repo.guardar(ID, { code: 'B' })).rejects.toBeInstanceOf(SedeCodigoDuplicadoError);
    });
  });

  it('guardar: sede inexistente o id inválido es null', async () => {
    await enA(async () => {
      expect(await repo.guardar(ID, { name: 'x' })).toBeNull();
      expect(await repo.guardar('xx', {})).toBeNull();
    });
  });

  it('guardarResolucion: la de factura va en resolucionFe y las demás reemplazan a la de su tipo', async () => {
    await enA(async () => {
      await repo.crear(ID, {
        id: ID,
        code: 'A',
        name: 'A',
        resolucionesFe: [
          { tipoDocumento: 'pos', prefijo: 'P' },
          { tipoDocumento: 'credit_note', prefijo: 'NC' },
        ],
      });
      await repo.guardarResolucion(ID, 'invoice', {
        numero: '9',
        prefijo: 'fe',
        vigenciaHasta: new Date('2027-01-01T00:00:00Z'),
      });
      await repo.guardarResolucion(ID, 'pos', { tipoDocumento: 'pos', prefijo: 'P2' });
      const sede = (await repo.buscarPorId(ID))!;
      expect(sede.resolucionFe).toEqual({
        numero: '9',
        prefijo: 'FE',
        tipoDocumento: 'invoice',
        vigenciaHasta: new Date('2027-01-01T00:00:00Z'),
      });
      expect(sede.resolucionesFe).toEqual([
        { tipoDocumento: 'credit_note', prefijo: 'NC' },
        { tipoDocumento: 'pos', prefijo: 'P2' },
      ]);
      // Una sede que no existe no falla.
      await expect(repo.guardarResolucion(ID2, 'invoice', { numero: '1' })).resolves.toBeUndefined();
    });
  });

  it('la clave técnica sobrevive a guardarResolucion y se lee con conClaves', async () => {
    await enA(async () => {
      await repo.crear(ID, { id: ID, code: 'A', name: 'A' });
      await repo.guardarResolucion(ID, 'invoice', claves);
      expect((await repo.buscarPorId(ID, { conClaves: true }))!.resolucionFe!.claveTecnicaCifrada).toEqual(
        claves.claveTecnicaCifrada,
      );
      expect((await repo.buscarPorId(ID))!.resolucionFe).not.toHaveProperty('claveTecnicaCifrada');
    });
  });

  it('aislamiento: la empresa B no ve ni modifica las sedes de A', async () => {
    await enA(() => repo.crear(ID, { id: ID, code: 'A', name: 'De A' }));
    await en(B, async () => {
      expect(await repo.listar()).toEqual([]);
      expect(await repo.buscarPorId(ID)).toBeNull();
      expect(await repo.contar()).toBe(0);
      expect(await repo.guardar(ID, { name: 'Hackeada' })).toBeNull();
      await repo.enlazarEmisor(ID, EMISOR);
      await repo.guardarResolucion(ID, 'invoice', { numero: 'X' });
      expect(await repo.listarConNitSalvo(ID2)).toEqual([]);
    });
    const sede = await enA(() => repo.buscarPorId(ID));
    expect(sede).toMatchObject({ name: 'De A' });
    expect(sede).not.toHaveProperty('emisorId');
    expect(sede!.resolucionFe).toBeUndefined();
  });

  it('un código o un nombre de sede en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      await expect(repo.crear(ID, { id: ID, code: '', name: 'Centro' })).rejects.toBeInstanceOf(Error);
      await expect(repo.crear(ID, { id: ID, code: 'C1', name: '' })).rejects.toBeInstanceOf(Error);
    });
  });
});
