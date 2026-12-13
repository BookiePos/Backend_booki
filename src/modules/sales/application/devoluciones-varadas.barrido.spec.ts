import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { TenantContext } from '../../../shared/tenancy/tenant-context';

vi.mock('./sale-returns.service', () => ({ SaleReturnsService: class {} }));
vi.mock('./notas-sin-referencia.service', () => ({ NotasSinReferenciaService: class {} }));
vi.mock('./saldo-favor.service', () => ({ SaldoFavorService: class {} }));
vi.mock('../../control/application/business.service', () => ({ BusinessService: class {} }));

import { DevolucionesVaradasBarrido } from './devoluciones-varadas.barrido';

/**
 * Barrido de devoluciones varadas (N2): recorre las empresas activas y, dentro
 * del contexto de CADA una (los modelos son proxies inertes fuera de él),
 * completa sus devoluciones en curso.
 */
describe('DevolucionesVaradasBarrido', () => {
  const empresa = (n: number) => ({ id: new Types.ObjectId().toString(), dbName: `biz_${n}`, tipoNegocio: 'tienda' });

  it('completa empresa por empresa, cada una en su propio contexto', async () => {
    const empresas = [empresa(1), empresa(2)];
    const vistas: (string | undefined)[] = [];
    const returns = {
      completarVaradas: vi.fn(async () => {
        vistas.push(TenantContext.current()?.dbName);
        return { completadas: 1, pendientesCaja: 0, fallidas: 0, ocupadas: 0 };
      }),
    };
    const barrido = new DevolucionesVaradasBarrido(
      { listActive: async () => empresas } as never,
      returns as never,
    );
    const r = await barrido.barrer();
    expect(r.estado).toBe('ok');
    expect(r.cifras).toMatchObject({ empresas: 2, completadas: 2 });
    expect(vistas.sort()).toEqual(['biz_1', 'biz_2']);
  });

  it('una devolución que sigue en curso pone el barrido en error (el cron sale en rojo)', async () => {
    const barrido = new DevolucionesVaradasBarrido(
      { listActive: async () => [empresa(1)] } as never,
      { completarVaradas: async () => ({ completadas: 0, pendientesCaja: 0, fallidas: 1, ocupadas: 0 }) } as never,
    );
    const r = await barrido.barrer();
    expect(r.estado).toBe('error');
    expect(r.detalle).toContain('siguen en curso');
  });

  it('las pendientes de caja no son error del cron: se reportan en el detalle (N6)', async () => {
    const barrido = new DevolucionesVaradasBarrido(
      { listActive: async () => [empresa(1), empresa(2)] } as never,
      { completarVaradas: async () => ({ completadas: 0, pendientesCaja: 2, fallidas: 0, ocupadas: 0 }) } as never,
    );
    const r = await barrido.barrer();
    expect(r.estado).toBe('ok');
    expect(r.detalle).toBe('pendientes de caja: 4');
    expect(r.cifras).toMatchObject({ pendientesCaja: 4 });
  });

  it('nunca lanza: el fallo de una empresa se reporta y las demás siguen', async () => {
    const llamadas = vi.fn()
      .mockRejectedValueOnce(new Error('base caída'))
      .mockResolvedValueOnce({ completadas: 1, pendientesCaja: 0, fallidas: 0, ocupadas: 0 });
    const barrido = new DevolucionesVaradasBarrido(
      { listActive: async () => [empresa(1), empresa(2)] } as never,
      { completarVaradas: llamadas } as never,
    );
    const r = await barrido.barrer();
    expect(r.estado).toBe('error');
    expect(llamadas).toHaveBeenCalledTimes(2);
  });

  it('también termina los descuentos sin referencia varados (Fase 6C), en el contexto de cada empresa', async () => {
    const empresas = [empresa(1)];
    const vistas: (string | undefined)[] = [];
    const returns = { completarVaradas: vi.fn(async () => ({ completadas: 0, pendientesCaja: 0, fallidas: 0, ocupadas: 0 })) };
    const sinReferencia = {
      completarVaradas: vi.fn(async () => {
        vistas.push(TenantContext.current()?.dbName);
        return { completadas: 1, pendientesCaja: 1, fallidas: 0 };
      }),
    };
    const barrido = new DevolucionesVaradasBarrido(
      { listActive: async () => empresas } as never,
      returns as never,
      sinReferencia as never,
    );
    const r = await barrido.barrer();
    expect(vistas).toEqual(['biz_1']);
    expect(r.estado).toBe('ok');
    expect(r.cifras).toMatchObject({ completadas: 1, pendientesCaja: 1 });
  });

  it('aplica los movimientos de saldo a favor sin efecto (Fase 6C) en el contexto de cada empresa', async () => {
    const vistas: (string | undefined)[] = [];
    const returns = { completarVaradas: vi.fn(async () => ({ completadas: 0, pendientesCaja: 0, fallidas: 0, ocupadas: 0 })) };
    const saldoFavor = {
      aplicarPendientes: vi.fn(async () => {
        vistas.push(TenantContext.current()?.dbName);
        return { aplicados: 2, fallidos: 0 };
      }),
    };
    const barrido = new DevolucionesVaradasBarrido(
      { listActive: async () => [empresa(7)] } as never,
      returns as never,
      undefined,
      saldoFavor as never,
    );
    const r = await barrido.barrer();
    expect(vistas).toEqual(['biz_7']);
    expect(r.cifras).toMatchObject({ saldosAplicados: 2 });
  });
});
