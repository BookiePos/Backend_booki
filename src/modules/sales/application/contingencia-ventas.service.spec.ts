import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';

vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: {
      createForClass: () => ({ index: () => undefined, pre: () => undefined, virtual: () => ({ get: () => undefined }) }),
    },
  };
});
const tareas: Promise<unknown>[] = [];
vi.mock('@vercel/functions', () => ({ waitUntil: (p: Promise<unknown>) => tareas.push(p) }));

import { ContingenciaVentasService, MENSAJE_NO_PENDIENTE } from './contingencia-ventas.service';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import { devolucionDePrueba, devolucionesEnMemoria, nuevoIdDePrueba, ventaDePrueba, ventasEnMemoria } from '../testing/repositorios-en-memoria.test';

/**
 * Transcripción de contingencia desde ventas (Fase 9): el documento primero y
 * después, en orden, las notas de lo que pasó mientras la venta no lo tenía
 * (hallazgo (d) de la 6B). Falla cerrado y es idempotente.
 */
describe('ContingenciaVentasService', () => {
  const sedeId = nuevoIdDePrueba();
  const user = { email: 'a@x.co', role: 'owner', permissions: [], sedeIds: [] } as unknown as JwtUser;
  let orden: string[];
  let sale: any;
  let ventas: ReturnType<typeof ventasEnMemoria>;
  let registros: ReturnType<typeof devolucionesEnMemoria>;
  let notas: { emitir: ReturnType<typeof vi.fn> };
  let puerto: any;
  let svc: ContingenciaVentasService;

  beforeEach(() => {
    orden = [];
    tareas.length = 0;
    sale = ventaDePrueba({
      sedeId,
      saleNumber: 'FV-000042',
      status: 'void',
      documentoFiscal: { solicitado: 'pos_anonimo', estado: 'pendiente_contingencia_07' },
    });
    ventas = ventasEnMemoria([sale]);
    for (const m of ['fijarDocumentoFiscalSiPendienteOIgual', 'fijarNotaAnulacion'] as const) {
      const real = ventas[m].getMockImplementation() as (...a: unknown[]) => Promise<void>;
      ventas[m].mockImplementation((async (...a: unknown[]) => {
        orden.push(m === 'fijarNotaAnulacion' ? 'venta:notaAnulacion' : 'venta:documentoFiscal');
        return real(...a);
      }) as never);
    }
    registros = devolucionesEnMemoria([
      // Ya resuelta «sin nota»: el reintento igual la emite (solo el conteo la excluye).
      devolucionDePrueba({ saleId: sale.id, kind: 'devolucion', createdAt: new Date(1), notaFiscal: { estado: 'sin_nota' } }),
      devolucionDePrueba({ saleId: sale.id, kind: 'rebaja', createdAt: new Date(2) }),
    ]);
    notas = {
      emitir: vi.fn(async (_s: any, sol: any) => {
        orden.push(`nota:${sol.origen}`);
        return { estado: 'emitida', documentoId: `n-${sol.origen}`, fullNumber: 'NAC1' };
      }),
    };
    puerto = {
      transcribirContingencia: vi.fn(async () => {
        orden.push('documento');
        return { documentoId: 'd1', tipo: 'pos', fullNumber: 'CONT1', cude: 'c', dianStatus: 'draft' };
      }),
      transmitirContingencia: vi.fn(async () => {
        orden.push('transmitir');
      }),
    };
    const devoluciones = { solicitudNota: (r: any) => ({ origen: `${r.kind}:${String(r._id)}`, concepto: '1', motivo: 'x' }) };
    svc = new ContingenciaVentasService(
      { get: () => puerto } as never,
      ventas,
      registros,
      notas as never,
      devoluciones as never,
    );
  });

  it('documento, la venta queda emitida, notas en orden (devolución, rebaja, anulación) y después la transmisión', async () => {
    const r = await svc.transcribir(sale.id, user);
    await Promise.all(tareas);
    expect(orden).toEqual([
      'documento',
      'venta:documentoFiscal',
      `nota:devolucion:${registros.filas[0]!.id}`,
      `nota:rebaja:${registros.filas[1]!.id}`,
      `nota:anulacion:${sale.id}`,
      'venta:notaAnulacion',
      'transmitir',
    ]);
    expect(r.pendientes).toBe(0);
    expect(r.notas.map((n) => n.operacion)).toEqual(['devolucion', 'rebaja', 'anulacion']);
    expect(registros.actualizar).toHaveBeenCalledTimes(2);
  });

  it('una nota que falla detiene las siguientes (orden) y se informa; el documento queda', async () => {
    notas.emitir.mockImplementationOnce(async () => {
      throw new ConflictException('tope excedido');
    });
    const r = await svc.transcribir(sale.id, user);
    expect(r.notas).toEqual([{ operacion: 'devolucion', id: registros.filas[0]!.id, error: 'tope excedido' }]);
    expect(r.pendientes).toBe(1);
    expect(notas.emitir).toHaveBeenCalledTimes(1);
  });

  it('el documento no se puede transcribir: lanza y no toca la venta ni emite notas', async () => {
    puerto.transcribirContingencia.mockRejectedValue(new BadRequestException('sin numeración'));
    await expect(svc.transcribir(sale.id, user)).rejects.toThrow('sin numeración');
    expect(ventas.fijarDocumentoFiscalSiPendienteOIgual).not.toHaveBeenCalled();
    expect(notas.emitir).not.toHaveBeenCalled();
  });

  it('una venta sin documento pendiente no se transcribe; una sin acceso a la sede, 403', async () => {
    ventas.filas[0]!.documentoFiscal = undefined;
    await expect(svc.transcribir(sale.id, user)).rejects.toThrow(MENSAJE_NO_PENDIENTE);
    ventas.filas[0]!.documentoFiscal = { solicitado: 'pos_anonimo', estado: 'error' };
    await expect(svc.transcribir(sale.id, user)).rejects.toThrow(MENSAJE_NO_PENDIENTE);
    ventas.filas[0]!.documentoFiscal = { solicitado: 'pos_anonimo', estado: 'pendiente_contingencia_07' };
    const cajero = { ...user, role: 'cashier', sedeIds: [nuevoIdDePrueba()] } as unknown as JwtUser;
    await expect(svc.transcribir(sale.id, cajero)).rejects.toThrow();
    expect(puerto.transcribirContingencia).not.toHaveBeenCalled();
  });

  it('reintento sobre una venta ya transcrita: sigue con las notas que faltan (anulación ya emitida no se repite)', async () => {
    ventas.filas[0]!.documentoFiscal = { solicitado: 'pos_anonimo', estado: 'emitido', documentoId: 'd1' };
    ventas.filas[0]!.notaAnulacion = { estado: 'emitida' };
    registros.filas.splice(0, registros.filas.length);
    const r = await svc.transcribir(sale.id, user);
    expect(r.notas).toEqual([]);
    expect(puerto.transcribirContingencia).toHaveBeenCalledTimes(1);
  });
  describe('conNotasPendientes', () => {
    const venta = (o: any = {}) => ({
      _id: nuevoIdDePrueba(),
      status: 'completed',
      documentoFiscal: { solicitado: 'pos_anonimo', estado: 'emitido', documentoId: 'd1' },
      ...o,
    });
    /** Devoluciones sin nota que devuelve el modelo, por venta. */
    const conRegistros = (ids: string[]) => {
      registros.contarSinNotaPorVenta.mockImplementation(async () => {
        const m = new Map<string, number>();
        for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
        return m;
      });
    };

    it('suma devoluciones sin nota, anulación sin nota y notas sin aceptar en una venta emitida de contingencia', async () => {
      const v = venta({ status: 'void' });
      conRegistros([v._id, v._id]);
      puerto.notasPorTransmitir = vi.fn(async () => ({ d1: 3 }));
      const [r] = await svc.conNotasPendientes([v]);
      expect((r as any).documentoFiscal.notasPendientes).toBe(2 + 1 + 3);
      expect(registros.contarSinNotaPorVenta).toHaveBeenCalledWith([v._id]);
    });

    it('las notas resueltas «sin_nota» no cuentan: el número puede bajar a 0', async () => {
      const v = venta({ status: 'void', notaAnulacion: { estado: 'sin_nota' } });
      conRegistros([]);
      puerto.notasPorTransmitir = vi.fn(async () => ({ d1: 0 }));
      const [r] = await svc.conNotasPendientes([v]);
      expect((r as any).documentoFiscal.notasPendientes).toBe(0);
      // El conteo excluye «sin_nota»; el listado del reintento no se tocó.
      expect(registros.contarSinNotaPorVenta).toHaveBeenCalledTimes(1);
    });

    it('si notasPorTransmitir falla no se cae el listado: todo da 0', async () => {
      puerto.notasPorTransmitir = vi.fn(async () => {
        throw new Error('mongo caído');
      });
      const [r] = await svc.conNotasPendientes([venta()]);
      expect((r as any).documentoFiscal.notasPendientes).toBe(0);
    });

    it('con todo emitido y aceptado da 0 (no ofrece Transcribir)', async () => {
      const v = venta({ status: 'void', notaAnulacion: { estado: 'emitida' } });
      conRegistros([]);
      puerto.notasPorTransmitir = vi.fn(async () => ({ d1: 0 }));
      const [r] = await svc.conNotasPendientes([v]);
      expect((r as any).documentoFiscal.notasPendientes).toBe(0);
    });

    it('un documento normal (no de contingencia) da 0 y no consulta devoluciones', async () => {
      puerto.notasPorTransmitir = vi.fn(async () => ({}));
      const [r] = await svc.conNotasPendientes([venta()]);
      expect((r as any).documentoFiscal.notasPendientes).toBe(0);
      expect(registros.contarSinNotaPorVenta).not.toHaveBeenCalled();
    });

    it('una venta pendiente de transcribir o sin documento fiscal no consulta nada', async () => {
      puerto.notasPorTransmitir = vi.fn();
      const pendiente = venta({ documentoFiscal: { solicitado: 'pos_anonimo', estado: 'pendiente_contingencia_07' } });
      const sinFiscal = { _id: nuevoIdDePrueba(), status: 'completed' };
      const [a, b] = await svc.conNotasPendientes([pendiente, sinFiscal]);
      expect((a as any).documentoFiscal.notasPendientes).toBe(0);
      expect(b).toBe(sinFiscal);
      expect(puerto.notasPorTransmitir).not.toHaveBeenCalled();
    });

    it('sin el método en el puerto no puede saber cuáles son de contingencia: 0', async () => {
      const [r] = await svc.conNotasPendientes([venta()]);
      expect((r as any).documentoFiscal.notasPendientes).toBe(0);
    });
  });
});
