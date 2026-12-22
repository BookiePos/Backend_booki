import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { MetodoPagoPgRepository } from './metodo-pago.pg-repository';
import { PagoPgRepository } from './pago.pg-repository';
import { SuscripcionPgRepository } from './suscripcion.pg-repository';

describe('Facturación sobre Postgres (plano de control)', () => {
  let base: BasePrueba;
  let subs: SuscripcionPgRepository;
  let pagos: PagoPgRepository;
  let metodos: MetodoPagoPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    subs = new SuscripcionPgRepository(base.servicio);
    pagos = new PagoPgRepository(base.servicio);
    metodos = new MetodoPagoPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const alta = {
    plan: 'control',
    billingCycle: 'monthly',
    addOns: { payroll: true } as never,
    paymentSourceId: 3_000_000_001,
    customerEmail: 'a@b.co',
    amountInCents: 12_990_000,
    status: 'pending',
    lastChargeAttemptAt: new Date('2026-12-01T00:00:00Z'),
    failedAttempts: 0,
  };
  const nuevoPago = (reference: string, extra = {}) => ({
    businessId: 'b1',
    reference,
    kind: 'renewal',
    amountInCents: 5_000_000,
    status: 'pending',
    ...extra,
  });

  describe('MetodoPago', () => {
    it('guardar crea o reemplaza (una por empresa) y buscar devuelve la forma de Mongo', async () => {
      expect(await metodos.buscarPorEmpresa('b1')).toBeNull();
      await metodos.guardar('b1', { paymentSourceId: 1, customerEmail: 'a@b.co', brand: null, lastFour: null });
      const a = (await metodos.buscarPorEmpresa('b1'))!;
      expect(a).toMatchObject({ businessId: 'b1', paymentSourceId: 1, brand: null, lastFour: null });
      expect(a._id).toBe(a.id);
      await metodos.guardar('b1', { paymentSourceId: 2, customerEmail: 'c@d.co', brand: 'VISA', lastFour: '4242' });
      const b = (await metodos.buscarPorEmpresa('b1'))!;
      expect(b).toMatchObject({ id: a.id, paymentSourceId: 2, brand: 'VISA', lastFour: '4242' });
      await metodos.guardar('b2', { paymentSourceId: 9, customerEmail: 'x@y.co', brand: null, lastFour: null });
      expect((await metodos.buscarPorEmpresa('b1'))!.paymentSourceId).toBe(2);
    });
  });

  describe('Suscripcion', () => {
    it('guardarAlta es upsert por empresa y conserva lo que el alta no fija', async () => {
      const s = await subs.guardarAlta('b1', alta);
      expect(s).toMatchObject({ businessId: 'b1', paymentSourceId: 3_000_000_001, failedAttempts: 0, addOns: { payroll: true } });
      expect(s.canceledAt).toBeUndefined();
      expect(s).not.toHaveProperty('seq');
      await subs.actualizar(s.id, { canceledAt: new Date('2026-12-05T00:00:00Z') });
      const otra = await subs.guardarAlta('b1', { ...alta, plan: 'plus', status: 'active' });
      expect(otra.id).toBe(s.id);
      expect(otra).toMatchObject({ plan: 'plus', status: 'active', canceledAt: new Date('2026-12-05T00:00:00Z') });
    });

    it('actualizar: undefined no toca, null quita el campo', async () => {
      const s = await subs.guardarAlta('b1', alta);
      await subs.actualizar(s.id, { nextChargeAt: new Date('2027-01-01T00:00:00Z'), lastTransactionId: 't1' });
      await subs.actualizar(s.id, { nextChargeAt: null, lastTransactionId: undefined, status: 'canceled' });
      const r = (await subs.buscarPorEmpresa('b1'))!;
      expect(r.nextChargeAt).toBeUndefined();
      expect(r.lastTransactionId).toBe('t1');
      expect(r.status).toBe('canceled');
      await subs.actualizar(s.id, { accessEndedAt: undefined }); // sin cambios: no escribe
    });

    it('apuntarATarjeta cambia fuente y correo de la empresa', async () => {
      await subs.guardarAlta('b1', alta);
      await subs.guardarAlta('b2', alta);
      await subs.apuntarATarjeta('b1', 77, 'n@n.co');
      expect(await subs.buscarPorEmpresa('b1')).toMatchObject({ paymentSourceId: 77, customerEmail: 'n@n.co' });
      expect(await subs.buscarPorEmpresa('b2')).toMatchObject({ paymentSourceId: alta.paymentSourceId });
    });

    it('los listados filtran por estado y fecha', async () => {
      const ahora = new Date('2026-12-10T00:00:00Z');
      const a = await subs.guardarAlta('a', { ...alta, status: 'active' });
      const b = await subs.guardarAlta('b', { ...alta, status: 'active' });
      await subs.guardarAlta('c', { ...alta, status: 'past_due' });
      const d = await subs.guardarAlta('d', { ...alta, status: 'canceled' });
      const e = await subs.guardarAlta('e', { ...alta, status: 'canceled' });
      await subs.actualizar(a.id, { nextChargeAt: new Date('2026-12-09T00:00:00Z') });
      await subs.actualizar(b.id, { nextChargeAt: new Date('2026-12-11T00:00:00Z') });
      await subs.actualizar(d.id, { currentPeriodEnd: new Date('2026-12-01T00:00:00Z') });
      await subs.actualizar(e.id, { currentPeriodEnd: new Date('2026-12-01T00:00:00Z'), accessEndedAt: new Date('2026-12-02T00:00:00Z') });
      expect((await subs.listarPorCobrar(ahora)).map((x) => x.businessId)).toEqual(['a']);
      expect((await subs.listarEnMora()).map((x) => x.businessId)).toEqual(['c']);
      expect((await subs.listarCanceladasSinRetirar(ahora)).map((x) => x.businessId)).toEqual(['d']);
    });

    it('reservarIntentoDeCobro: gana uno solo y adelanta el cobro', async () => {
      const ahora = new Date('2026-12-10T00:00:00Z');
      const proximo = new Date('2027-01-10T00:00:00Z');
      const s = await subs.guardarAlta('b1', { ...alta, status: 'active' });
      await subs.actualizar(s.id, { nextChargeAt: new Date('2026-12-09T00:00:00Z') });
      const leida = (await subs.buscarPorEmpresa('b1'))!;
      const intento = new Date('2026-12-10T00:00:01Z');
      const r = await Promise.all([
        subs.reservarIntentoDeCobro(leida, intento, { ahora, proximoCobro: proximo }),
        subs.reservarIntentoDeCobro(leida, new Date('2026-12-10T00:00:02Z'), { ahora, proximoCobro: proximo }),
      ]);
      expect(r.filter(Boolean)).toHaveLength(1);
      const luego = (await subs.buscarPorEmpresa('b1'))!;
      expect(luego.nextChargeAt).toEqual(proximo);
      // con el cobro ya adelantado, otro barrido con la lectura vieja pierde
      expect(await subs.reservarIntentoDeCobro(leida, intento, { ahora, proximoCobro: proximo })).toBe(false);
    });

    it('reservarIntentoDeCobro sin lectura previa (nulo) en mora, sin tocar el cobro', async () => {
      const s = await subs.guardarAlta('b1', { ...alta, status: 'past_due' });
      await subs.actualizar(s.id, { lastChargeAttemptAt: null });
      expect(await subs.reservarIntentoDeCobro({ id: s.id, status: 'past_due' }, new Date('2026-12-10T00:00:00Z'))).toBe(true);
      expect(await subs.reservarIntentoDeCobro({ id: s.id, status: 'past_due' }, new Date('2026-12-11T00:00:00Z'))).toBe(false);
    });
  });

  describe('Pago', () => {
    it('crear devuelve la forma de Mongo (defaults) y la referencia duplicada es un E11000', async () => {
      const p = await pagos.crear(nuevoPago('r1', { addOns: { payroll: true }, plan: 'control' }));
      expect(p).toMatchObject({
        businessId: 'b1',
        reference: 'r1',
        applied: false,
        effectsDone: [],
        applyingAt: null,
        lastReconcileAt: null,
        status: 'pending',
        addOns: { payroll: true },
      });
      expect(p).not.toHaveProperty('wompiTransactionId');
      expect(p).not.toHaveProperty('seq');
      expect(p._id).toBe(p.id);
      await expect(pagos.crear(nuevoPago('r1'))).rejects.toMatchObject({ code: 11000 });
    });

    it('buscar por referencia y por empresa+referencia', async () => {
      await pagos.crear(nuevoPago('r1'));
      expect((await pagos.buscarPorReferencia('r1'))?.reference).toBe('r1');
      expect(await pagos.buscarPorReferencia('nada')).toBeNull();
      expect(await pagos.buscarDeEmpresaPorReferencia('b1', 'r1')).not.toBeNull();
      expect(await pagos.buscarDeEmpresaPorReferencia('b2', 'r1')).toBeNull();
    });

    it('listarRecientesDeEmpresa: más reciente primero, con tope y desempate estable', async () => {
      await pagos.crear(nuevoPago('r1'));
      await pagos.crear(nuevoPago('r2'));
      await pagos.crear(nuevoPago('r3'));
      await pagos.crear(nuevoPago('x', { businessId: 'b2' }));
      const l = await pagos.listarRecientesDeEmpresa('b1', 2);
      expect(l.map((p) => p.reference)).toEqual(['r3', 'r2']);
    });

    it('pasarDePendienteA es atómica: solo uno gana y no toca un aplicado', async () => {
      const p = await pagos.crear(nuevoPago('r1'));
      const r = await Promise.all([pagos.pasarDePendienteA(p.id, 'approved'), pagos.pasarDePendienteA(p.id, 'declined')]);
      expect(r.filter(Boolean)).toHaveLength(1);
      expect(await pagos.pasarDePendienteA(p.id, 'declined')).toBe(false);
      const q = await pagos.crear(nuevoPago('r2'));
      await pagos.cerrarAplicacion(q.id);
      expect(await pagos.pasarDePendienteA(q.id, 'approved')).toBe(false);
    });

    it('reservarAplicacion: una sola reserva viva; caduca; ignora aprobados de otra versión', async () => {
      const p = await pagos.crear(nuevoPago('r1'));
      const t0 = new Date('2026-12-10T10:00:00Z');
      const caducaAntes0 = new Date('2026-12-10T09:55:00Z');
      const [a, b] = await Promise.all([
        pagos.reservarAplicacion(p.id, t0, caducaAntes0, 2),
        pagos.reservarAplicacion(p.id, t0, caducaAntes0, 2),
      ]);
      expect([a, b].filter(Boolean)).toHaveLength(1);
      const ganador = (a ?? b)!;
      expect(ganador).toMatchObject({ status: 'approved', applyingAt: t0, applyVersion: 2 });
      // reserva viva: otro no entra
      expect(await pagos.reservarAplicacion(p.id, new Date('2026-12-10T10:01:00Z'), caducaAntes0, 2)).toBeNull();
      // caducada: sí
      const t1 = new Date('2026-12-10T10:10:00Z');
      expect(await pagos.reservarAplicacion(p.id, t1, new Date('2026-12-10T10:05:00Z'), 2)).toMatchObject({ applyingAt: t1 });
      // otra versión: aprobado del protocolo anterior no se toca
      expect(await pagos.reservarAplicacion(p.id, t1, new Date('2026-12-11T00:00:00Z'), 3)).toBeNull();
      // cerrar → no se reserva más
      await pagos.cerrarAplicacion(p.id);
      expect(await pagos.reservarAplicacion(p.id, t1, new Date('2026-12-12T00:00:00Z'), 2)).toBeNull();
      expect(await pagos.buscarPorReferencia('r1')).toMatchObject({ applied: true, applyingAt: null });
    });

    it('soltarReserva solo si sigue siendo la de ese applyingAt; anotarEfecto no repite', async () => {
      const p = await pagos.crear(nuevoPago('r1'));
      const t0 = new Date('2026-12-10T10:00:00Z');
      await pagos.reservarAplicacion(p.id, t0, new Date('2026-12-10T09:00:00Z'), 2);
      await pagos.soltarReserva(p.id, new Date('2026-12-10T10:00:01Z'));
      expect((await pagos.buscarPorReferencia('r1'))!.applyingAt).toEqual(t0);
      await pagos.soltarReserva(p.id, t0);
      expect((await pagos.buscarPorReferencia('r1'))!.applyingAt).toBeNull();
      await pagos.anotarEfecto(p.id, 'plan');
      await pagos.anotarEfecto(p.id, 'plan');
      await pagos.anotarEfecto(p.id, 'period');
      expect((await pagos.buscarPorReferencia('r1'))!.effectsDone).toEqual(['plan', 'period']);
    });

    it('listarAprobadosSinTerminar: versión, reserva caducada, menos tocados primero', async () => {
      const crear = async (ref: string) => (await pagos.crear(nuevoPago(ref)));
      const a = await crear('a');
      const b = await crear('b');
      const c = await crear('c');
      const d = await crear('d');
      const caducadaAntes = new Date('2026-12-10T10:00:00Z');
      await pagos.reservarAplicacion(a.id, new Date('2026-12-10T09:00:00Z'), caducadaAntes, 2); // caducada
      await pagos.reservarAplicacion(b.id, new Date('2026-12-10T10:30:00Z'), caducadaAntes, 2); // viva
      await pagos.reservarAplicacion(c.id, new Date('2026-12-10T09:00:00Z'), caducadaAntes, 1); // otra versión
      await pagos.reservarAplicacion(d.id, new Date('2026-12-10T09:00:00Z'), caducadaAntes, 2);
      await pagos.soltarReserva(d.id, new Date('2026-12-10T09:00:00Z')); // aprobado sin reserva
      const l = await pagos.listarAprobadosSinTerminar(2, caducadaAntes, 10);
      expect(l.map((p) => p.reference)).toEqual(['a', 'd']);
      expect(await pagos.listarAprobadosSinTerminar(2, caducadaAntes, 1)).toHaveLength(1);
    });

    it('listarPendientesParaConciliar: con transacción, viejos; nunca conciliados primero', async () => {
      const a = await pagos.crear(nuevoPago('a'));
      const b = await pagos.crear(nuevoPago('b'));
      const c = await pagos.crear(nuevoPago('c')); // sin transacción: no entra
      await pagos.crear(nuevoPago('d'));
      await pagos.fijarTransaccion(a.id, 'tx-a');
      await pagos.fijarTransaccion(b.id, 'tx-b');
      await pagos.marcarConciliado(a.id, new Date('2026-12-09T00:00:00Z'));
      void c;
      const l = await pagos.listarPendientesParaConciliar(new Date(Date.now() + 60_000), 10);
      expect(l.map((p) => p.reference)).toEqual(['b', 'a']);
      expect(await pagos.listarPendientesParaConciliar(new Date('2000-01-01'), 10)).toEqual([]);
    });
  });
});
