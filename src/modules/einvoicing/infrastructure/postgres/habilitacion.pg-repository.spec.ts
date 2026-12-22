import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import type { HabilitacionRepository } from '../../domain/repositories/habilitacion.repository';
import { HabilitacionFacturaPgRepository, HabilitacionNominaPgRepository } from './habilitacion.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const EMISOR = '65f0a0a0a0a0a0a0a0a0a0a1';
const SEDE = '65f0a0a0a0a0a0a0a0a0a0a2';

describe('Habilitaciones sobre Postgres', () => {
  let base: BasePrueba;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);

  beforeAll(async () => {
    base = await basePrueba();
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  for (const [nombre, crearRepo, clase] of [
    ['factura', (b: BasePrueba) => new HabilitacionFacturaPgRepository(b.servicio) as unknown as HabilitacionRepository<unknown>, 'fe'],
    ['nómina', (b: BasePrueba) => new HabilitacionNominaPgRepository(b.servicio) as unknown as HabilitacionRepository<unknown>, undefined],
  ] as const) {
    describe(nombre, () => {
      const repo = () => crearRepo(base);
      // Los servicios guardan los instantes del set como texto ISO (`toISOString()`), y
      // Mongo (Mixed) los devolvía como texto: así deben salir.
      const conjunto = () => ({ documentos: [{ n: 1, enviadoAt: '2026-12-01T10:00:00.000Z' }] }) as never;
      const crear = (e = A) => en(e, () => repo().crear({ emisorId: EMISOR, sedeId: SEDE, clase, conjunto: conjunto() }));

      it('crea y busca por emisor: referencias como cadena y el set con sus fechas en texto, como Mongo', async () => {
        const fila = await crear();
        const leida = await en(A, () => repo().buscar(EMISOR, clase));
        expect(leida).toMatchObject({ id: fila.id, _id: fila.id, emisorId: EMISOR, sedeId: SEDE });
        expect((leida!.conjunto as unknown as { documentos: { enviadoAt: string }[] }).documentos[0]!.enviadoAt).toEqual(
          '2026-12-01T10:00:00.000Z',
        );
        if (clase) expect(leida!.clase).toBe(clase);
        else expect(leida).not.toHaveProperty('clase');
        expect(leida).not.toHaveProperty('bloqueo');
      });

      it('un segundo set del mismo emisor choca con code 11000', async () => {
        await crear();
        await expect(crear()).rejects.toMatchObject({ code: 11000 });
      });

      it('tomarBloqueo: de dos corridas a la vez gana una; vencido se puede retomar', async () => {
        const fila = await crear();
        const hasta = new Date(Date.now() + 60_000);
        const [x, y] = await en(A, () =>
          Promise.all([repo().tomarBloqueo(fila.id, 'b1', hasta), repo().tomarBloqueo(fila.id, 'b2', hasta)]),
        );
        expect([x, y].filter(Boolean)).toHaveLength(1);
        const ganador = (x ?? y)!;
        expect(ganador.bloqueoHasta).toEqual(hasta);
        expect(await en(A, () => repo().tomarBloqueo(fila.id, 'b3', hasta))).toBeNull();
        await en(A, () => repo().soltar(fila.id, ganador.bloqueo!, conjunto()));
        // Un bloqueo ya vencido no impide que otra corrida lo tome.
        expect((await en(A, () => repo().tomarBloqueo(fila.id, 'b4', new Date(Date.now() - 1))))?.bloqueo).toBe('b4');
        expect((await en(A, () => repo().tomarBloqueo(fila.id, 'b5', hasta)))?.bloqueo).toBe('b5');
      });

      it('guardarConjunto y soltar solo con el bloqueo vigente', async () => {
        const fila = await crear();
        await en(A, () => repo().tomarBloqueo(fila.id, 'b1', new Date(Date.now() + 60_000)));
        await en(A, () => repo().guardarConjunto(fila.id, 'otro', { paso: 'ajeno' } as never));
        await en(A, () => repo().guardarConjunto(fila.id, 'b1', { paso: 2 } as never));
        expect((await en(A, () => repo().buscar(EMISOR, clase)))?.conjunto).toEqual({ paso: 2 });
        await en(A, () => repo().soltar(fila.id, 'b1', { paso: 3 } as never));
        const suelto = await en(A, () => repo().buscar(EMISOR, clase));
        expect(suelto?.conjunto).toEqual({ paso: 3 });
        expect(suelto).not.toHaveProperty('bloqueo');
        expect(suelto).not.toHaveProperty('bloqueoHasta');
      });

      it('listarPorActualizacion: el actualizado hace más tiempo primero', async () => {
        const uno = await crear();
        const dos = await en(A, () =>
          repo().crear({ emisorId: '65f0a0a0a0a0a0a0a0a0a0b9', sedeId: SEDE, clase, conjunto: conjunto() }),
        );
        await en(A, () => repo().tomarBloqueo(uno.id, 'b', new Date(Date.now() + 1000)));
        expect((await en(A, () => repo().listarPorActualizacion())).map((f) => f.id)).toEqual([dos.id, uno.id]);
      });

      it('aislamiento: B no ve, no bloquea ni escribe el set de A', async () => {
        const fila = await crear(A);
        expect(await en(B, () => repo().buscar(EMISOR, clase))).toBeNull();
        expect(await en(B, () => repo().listarPorActualizacion())).toEqual([]);
        expect(await en(B, () => repo().tomarBloqueo(fila.id, 'b', new Date(Date.now() + 1000)))).toBeNull();
        await expect(crear(B)).resolves.toMatchObject({ emisorId: EMISOR });
      });
    });
  }
});
