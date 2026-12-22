import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { ClienteDuplicadoError, type NuevoCliente } from '../../domain/customer';
import { ClientePgRepository } from './cliente.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

describe('ClientePgRepository', () => {
  let base: BasePrueba;
  let repo: ClientePgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new ClientePgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nuevo = (name: string, docNumber: string, extra: Partial<NuevoCliente> = {}): NuevoCliente => ({
    name,
    docType: 'CC',
    docNumber,
    creditLimit: 0,
    active: true,
    ...extra,
  });

  describe('listar', () => {
    it('sin texto solo trae activos, por nombre, y topa en el límite', async () => {
      await enA(async () => {
        await repo.crear(nuevo('Zeta', '1'));
        await repo.crear(nuevo('Alfa', '2'));
        await repo.crear(nuevo('Beta', '3'));
        await repo.crear(nuevo('Inactivo', '4', { active: false }));
        expect((await repo.listar({ incluirInactivos: false }, 200)).map((c) => c.name)).toEqual(['Alfa', 'Beta', 'Zeta']);
        expect((await repo.listar({ incluirInactivos: false }, 2)).map((c) => c.name)).toEqual(['Alfa', 'Beta']);
      });
    });

    it('puede incluir los inactivos', async () => {
      await enA(async () => {
        await repo.crear(nuevo('Activo', '1'));
        await repo.crear(nuevo('Inactivo', '2', { active: false }));
        expect(await repo.listar({ incluirInactivos: true }, 200)).toHaveLength(2);
      });
    });

    it('con el mismo nombre desempata por orden de creación', async () => {
      await enA(async () => {
        const a = await repo.crear(nuevo('Igual', '1'));
        const b = await repo.crear(nuevo('Igual', '2'));
        const c = await repo.crear(nuevo('Igual', '3'));
        expect((await repo.listar({ incluirInactivos: false }, 200)).map((x) => x.id)).toEqual([a.id, b.id, c.id]);
      });
    });

    it('busca por nombre, documento y teléfono sin distinguir mayúsculas', async () => {
      await enA(async () => {
        await repo.crear(nuevo('Ana Gómez', '111', { phone: '3001112233' }));
        await repo.crear(nuevo('Luis', '222ANA', { phone: '3004445566' }));
        await repo.crear(nuevo('Pedro', '333', { phone: '300ana' }));
        await repo.crear(nuevo('Nadie', '444'));
        const r = await repo.listar({ busqueda: 'ANA', incluirInactivos: false }, 200);
        expect(r.map((c) => c.name).sort()).toEqual(['Ana Gómez', 'Luis', 'Pedro']);
        expect((await repo.listar({ busqueda: '4445', incluirInactivos: false }, 200)).map((c) => c.name)).toEqual(['Luis']);
      });
    });

    it('el texto se busca literal: recorta los bordes y escapa los comodines', async () => {
      await enA(async () => {
        await repo.crear(nuevo('Comercial Pérez (h) SAS', '1'));
        await repo.crear(nuevo('Pérez h', '2'));
        await repo.crear(nuevo('100% Café', '3'));
        await repo.crear(nuevo('1000 Café', '4'));
        await repo.crear(nuevo('Con_guion', '5'));
        await repo.crear(nuevo('ConXguion', '6'));
        const nombres = async (busqueda: string) =>
          (await repo.listar({ busqueda, incluirInactivos: false }, 200)).map((c) => c.name);
        expect(await nombres('  Pérez (h)  ')).toEqual(['Comercial Pérez (h) SAS']);
        expect(await nombres('100%')).toEqual(['100% Café']);
        expect(await nombres('n_g')).toEqual(['Con_guion']);
        expect(await nombres('\\')).toEqual([]);
      });
    });

    it('un patrón que colgaría el servidor se trata como texto plano', async () => {
      await enA(async () => {
        await repo.crear(nuevo('a'.repeat(40), '1'));
        const inicio = Date.now();
        expect(await repo.listar({ busqueda: '(a+)+$', incluirInactivos: false }, 200)).toEqual([]);
        expect(Date.now() - inicio).toBeLessThan(1_000);
      });
    });
  });

  describe('escritura', () => {
    it('crear entrega id string con alias _id; los campos sin valor no salen, el texto vacío sí, y los arreglos salen vacíos', async () => {
      const c = await enA(() => repo.crear(nuevo('  Ana  ', '1', { notes: '', creditLimit: 5000 })));
      expect(c.id).toMatch(/^[0-9a-f]{24}$/);
      expect(c._id).toBe(c.id);
      expect(c.name).toBe('Ana');
      expect(c.notes).toBe('');
      expect(c.creditLimit).toBe(5000);
      expect(c.active).toBe(true);
      expect(c.responsabilidadesFiscales).toEqual([]);
      expect('phone' in c).toBe(false);
      expect('priceListId' in c).toBe(false);
      expect('businessId' in c).toBe(false);
      expect('seq' in c).toBe(false);
      expect(c.createdAt).toBeInstanceOf(Date);
    });

    it('crear guarda la lista de precios como cadena; sin lista no hay campo', async () => {
      const lista = nuevoId();
      const c = await enA(() => repo.crear(nuevo('Ana', '1', { priceListId: lista })));
      expect(c.priceListId).toBe(lista);
      expect((await enA(() => repo.crear(nuevo('Luis', '2')))).priceListId).toBeUndefined();
    });

    it('crear guarda los datos fiscales y las responsabilidades', async () => {
      const c = await enA(() =>
        repo.crear(
          nuevo('Empresa', '900', {
            docType: 'NIT',
            nitDv: '5',
            dianDocType: '31',
            tipoPersona: '1',
            responsabilidadesFiscales: ['O-13', 'O-15'],
            municipioDane: '05001',
          }),
        ),
      );
      expect(c).toMatchObject({ docType: 'NIT', nitDv: '5', responsabilidadesFiscales: ['O-13', 'O-15'], municipioDane: '05001' });
    });

    it('crear traduce el duplicado (tipo y número) a ClienteDuplicadoError; el mismo documento de otra empresa o de otro tipo sí cabe', async () => {
      await enA(() => repo.crear(nuevo('A', '1')));
      await expect(enA(() => repo.crear(nuevo('Otra', '1')))).rejects.toBeInstanceOf(ClienteDuplicadoError);
      await expect(enA(() => repo.crear(nuevo('Nit', '1', { docType: 'NIT' })))).resolves.toBeTruthy();
      await expect(enB(() => repo.crear(nuevo('De B', '1')))).resolves.toBeTruthy();
    });

    it('actualizar: lo presente se aplica, undefined no toca, null quita el campo y la lista va como cadena', async () => {
      const lista = nuevoId();
      const c = await enA(() => repo.crear(nuevo('A', '1', { phone: '300', email: 'a@x.co', priceListId: nuevoId() })));
      const r = await enA(() =>
        repo.actualizar(c.id, { name: ' B ', phone: null, email: undefined, priceListId: lista, creditLimit: 9 }),
      );
      expect(r!.name).toBe('B');
      expect('phone' in r!).toBe(false);
      expect(r!.email).toBe('a@x.co');
      expect(r!.priceListId).toBe(lista);
      expect(r!.creditLimit).toBe(9);
      expect(r!.updatedAt!.getTime()).toBeGreaterThanOrEqual(c.updatedAt!.getTime());

      const sinLista = await enA(() => repo.actualizar(c.id, { priceListId: null }));
      expect('priceListId' in sinLista!).toBe(false);
    });

    it('actualizar: un texto vacío se conserva como vacío', async () => {
      const c = await enA(() => repo.crear(nuevo('A', '1', { notes: 'x' })));
      expect((await enA(() => repo.actualizar(c.id, { notes: '' })))!.notes).toBe('');
    });

    it('actualizar sin cambios devuelve el cliente tal cual; inexistente es null', async () => {
      const c = await enA(() => repo.crear(nuevo('A', '1')));
      const igual = await enA(() => repo.actualizar(c.id, {}));
      expect(igual).toEqual(c);
      expect(await enA(() => repo.actualizar(nuevoId(), { name: 'X' }))).toBeNull();
    });

    it('un id inválido no consulta', async () => {
      await enA(async () => {
        expect(await repo.buscarPorId('x')).toBeNull();
        expect(await repo.actualizar('x', { active: false })).toBeNull();
      });
    });

    it('buscarPorId devuelve el cliente completo', async () => {
      const c = await enA(() => repo.crear(nuevo('A', '1')));
      expect(await enA(() => repo.buscarPorId(c.id))).toEqual(c);
      expect(await enA(() => repo.buscarPorId(nuevoId()))).toBeNull();
    });
  });

  it('aislamiento: la empresa B no ve ni modifica los clientes de A', async () => {
    const c = await enA(() => repo.crear(nuevo('De A', '1')));
    await enB(() => repo.crear(nuevo('De B', '2')));
    expect((await enB(() => repo.listar({ incluirInactivos: true }, 200))).map((x) => x.name)).toEqual(['De B']);
    expect(await enB(() => repo.buscarPorId(c.id))).toBeNull();
    expect(await enB(() => repo.actualizar(c.id, { name: 'Robado' }))).toBeNull();
    expect((await enA(() => repo.buscarPorId(c.id)))!.name).toBe('De A');
    expect((await enB(() => repo.listar({ busqueda: 'De A', incluirInactivos: true }, 200)))).toEqual([]);
  });
});
