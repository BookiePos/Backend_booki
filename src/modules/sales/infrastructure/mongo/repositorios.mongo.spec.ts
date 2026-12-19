import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';

vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: { createForClass: () => ({ index: () => undefined, pre: () => undefined }) },
  };
});

import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import { ContadorMongoRepository } from './contador.mongo-repository';
import { ConflictoOfflineMongoRepository } from './conflicto-offline.mongo-repository';
import { CuentaMongoRepository } from './cuenta.mongo-repository';
import { DevolucionMongoRepository } from './devolucion.mongo-repository';
import { LiquidacionPlataformaMongoRepository } from './liquidacion-plataforma.mongo-repository';
import { NotaSinReferenciaMongoRepository } from './nota-sin-referencia.mongo-repository';
import { ReclamoOfflineMongoRepository } from './reclamo-offline.mongo-repository';
import { ReservaOfflineMongoRepository } from './reserva-offline.mongo-repository';
import { SaldoFavorClienteMongoRepository, SaldoFavorMovimientoMongoRepository } from './saldo-favor.mongo-repository';
import { VentaMongoRepository } from './venta.mongo-repository';

const id = () => new Types.ObjectId().toString();
const A = id();
const B = id();

/** Documento mínimo: solo lo que `aPlano` lee. */
const doc = (obj: Record<string, unknown>) => ({ ...obj, toObject: () => ({ _id: new Types.ObjectId(), ...obj }) });
/** Consulta encadenable que termina en `exec`. */
function consulta<T>(resultado: T) {
  const q: any = {
    sort: vi.fn(() => q),
    limit: vi.fn(() => q),
    skip: vi.fn(() => q),
    select: vi.fn(() => q),
    lean: vi.fn(() => q),
    exec: async () => resultado,
  };
  return q;
}
const duplicado = (extra: object = {}) => Object.assign(new Error('E11000'), { code: 11000, ...extra });

describe('ContadorMongoRepository', () => {
  it('siguiente: $inc con upsert en una sola operación y devuelve el valor', async () => {
    const m: any = { findOneAndUpdate: vi.fn(() => consulta({ seq: 12 })) };
    expect(await new ContadorMongoRepository(m).siguiente('sale:s1', 3)).toBe(12);
    expect(m.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 'sale:s1' },
      { $inc: { seq: 3 } },
      { upsert: true, new: true },
    );
  });

  it('crearSiNoExiste: false con clave duplicada, y otros errores suben', async () => {
    const m: any = { create: vi.fn().mockRejectedValueOnce(duplicado()).mockRejectedValueOnce(new Error('caída')) };
    const repo = new ContadorMongoRepository(m);
    expect(await repo.crearSiNoExiste('idem:k', 5)).toBe(false);
    await expect(repo.crearSiNoExiste('idem:k', 5)).rejects.toThrow('caída');
  });

  it('retomarSiMenorQue: condiciona al valor viejo; eliminar borra', async () => {
    const m: any = { findOneAndUpdate: vi.fn(() => consulta({ seq: 1 })), deleteOne: vi.fn(() => consulta({})) };
    const repo = new ContadorMongoRepository(m);
    expect(await repo.retomarSiMenorQue('idem:k', 100, 200)).toBe(true);
    expect(m.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: 'idem:k', seq: { $lt: 100 } });
    await repo.eliminar('idem:k');
    expect(m.deleteOne).toHaveBeenCalledWith({ _id: 'idem:k' });
  });
});

describe('CuentaMongoRepository', () => {
  it('tomarCobro: exige abierta y la secuencia leída, y escribe lo pagado de cada línea', async () => {
    const m: any = { findOneAndUpdate: vi.fn(() => consulta(doc({ sedeId: new Types.ObjectId(A), lines: [] }))) };
    const cierre = new Date();
    const r = await new CuentaMongoRepository(m).tomarCobro(B, 4, [1, 2], cierre);
    const [filtro, cambio] = m.findOneAndUpdate.mock.calls[0];
    expect(String(filtro._id)).toBe(B);
    expect(filtro).toMatchObject({ status: 'open', paymentSeq: 4 });
    expect(cambio.$set).toEqual({
      paymentSeq: 5,
      'lines.0.paidQty': 1,
      'lines.1.paidQty': 2,
      status: 'closed',
      closedAt: cierre,
    });
    expect(r?.sedeId).toBe(A);
  });

  it('tomarCobro: null si perdió; devolverCobro reabre y quita closedAt; enlazarVenta guarda la última y todas', async () => {
    const m: any = { findOneAndUpdate: vi.fn(() => consulta(null)), updateOne: vi.fn(() => consulta({})) };
    const repo = new CuentaMongoRepository(m);
    expect(await repo.tomarCobro(B, 0, [1])).toBeNull();
    await repo.devolverCobro(B, [0, 2]);
    expect(m.updateOne.mock.calls[0][1]).toEqual({
      $set: { 'lines.0.paidQty': 0, 'lines.1.paidQty': 2, status: 'open' },
      $unset: { closedAt: '' },
    });
    await repo.enlazarVenta(B, A);
    const upd = m.updateOne.mock.calls[1][1];
    expect(String(upd.$set.saleId)).toBe(A);
    expect(String(upd.$push.saleIds)).toBe(A);
  });

  it('crear: el número repetido sale como ClaveDuplicadaError; buscarPorId con id inválido es null', async () => {
    const m: any = { create: vi.fn().mockRejectedValue(duplicado()) };
    const repo = new CuentaMongoRepository(m);
    await expect(repo.crear({ orderNumber: 'x' } as never)).rejects.toBeInstanceOf(ClaveDuplicadaError);
    expect(await repo.buscarPorId('x')).toBeNull();
  });

  it('listarPorSede y actualizar (set de undefined quita el campo)', async () => {
    const d: any = { ...doc({ lines: [] }), set: vi.fn(), save: vi.fn(async () => undefined) };
    const m: any = { find: vi.fn(() => consulta([doc({ lines: [] })])), findById: vi.fn(() => consulta(d)) };
    const repo = new CuentaMongoRepository(m);
    expect(await repo.listarPorSede(A, 'open')).toHaveLength(1);
    await repo.actualizar(B, { label: undefined, status: 'void' });
    expect(d.set).toHaveBeenCalledWith('label', undefined);
    expect(d.save).toHaveBeenCalled();
  });
});

describe('VentaMongoRepository', () => {
  it('crear: traduce el índice que chocó', async () => {
    const m: any = { create: vi.fn() };
    const repo = new VentaMongoRepository(m);
    const casos: [object, string][] = [
      [{ keyPattern: { 'platform.externalId': 1 } }, 'pedido_plataforma'],
      [{ keyPattern: { offlineId: 1 } }, 'llave_de_cobro'],
      [{ keyPattern: { sedeId: 1, saleNumber: 1 } }, 'numero_de_venta'],
      [{ keyPattern: {} , message: 'pedido_plataforma_unico dup' }, 'pedido_plataforma'],
    ];
    for (const [extra, esperada] of casos) {
      m.create.mockRejectedValueOnce(duplicado(extra));
      await expect(repo.crear({} as never)).rejects.toMatchObject({ restriccion: esperada });
    }
    m.create.mockRejectedValueOnce(new Error('caída'));
    await expect(repo.crear({} as never)).rejects.toThrow('caída');
  });

  it('tomarParaAnular: el flip lleva TODAS las condiciones en la misma escritura', async () => {
    const m: any = { findOneAndUpdate: vi.fn(() => consulta(doc({ status: 'void', sedeId: new Types.ObjectId(A) }))) };
    const v = await new VentaMongoRepository(m).tomarParaAnular(B, ['regularizado']);
    const [filtro, cambio] = m.findOneAndUpdate.mock.calls[0];
    expect(filtro).toMatchObject({
      status: { $ne: 'void' },
      'platform.settlementId': { $exists: false },
      'offlineOverride.faltantes.status': { $nin: ['regularizado'] },
    });
    expect(cambio).toEqual({ $set: { status: 'void' } });
    expect(v?.sedeId).toBe(A);
  });

  it('reservarParaLiquidacion devuelve cuántos alcanzó; liberar quita la marca', async () => {
    const m: any = { updateMany: vi.fn(() => consulta({ modifiedCount: 2 })) };
    const repo = new VentaMongoRepository(m);
    expect(await repo.reservarParaLiquidacion([A, B], A, 'rappi', B)).toBe(2);
    expect(m.updateMany.mock.calls[0][0]).toMatchObject({ status: 'completed', 'platform.settlementId': { $exists: false } });
    await repo.liberarDeLiquidacion(B);
    expect(m.updateMany.mock.calls[1][1]).toEqual({ $unset: { 'platform.settlementId': '' } });
  });

  it('documento fiscal: cada variante lleva su condición', async () => {
    const m: any = { updateOne: vi.fn(() => consulta({})) };
    const repo = new VentaMongoRepository(m);
    const d = { solicitado: 'fev', estado: 'emitido' } as never;
    await repo.fijarDocumentoFiscalSiPendiente(A, d);
    await repo.fijarDocumentoFiscalSiNoEmitido(A, d);
    await repo.fijarDocumentoFiscalSiPendienteOIgual(A, 'd1', d);
    expect(m.updateOne.mock.calls[0][0]).toMatchObject({ 'documentoFiscal.estado': 'pendiente_contingencia_07' });
    expect(m.updateOne.mock.calls[1][0]).toMatchObject({ 'documentoFiscal.estado': { $ne: 'emitido' } });
    expect(m.updateOne.mock.calls[2][0].$or).toHaveLength(2);
  });

  it('faltantes offline: candado con vida, marca por estado (y producto) con arrayFilters', async () => {
    const m: any = { findOneAndUpdate: vi.fn(() => consulta(doc({ sedeId: new Types.ObjectId(A) }))), updateOne: vi.fn(() => consulta({})) };
    const repo = new VentaMongoRepository(m);
    const ahora = new Date();
    const antes = new Date(ahora.getTime() - 1);
    await repo.tomarRegularizacion(B, ahora, antes);
    expect(m.findOneAndUpdate.mock.calls[0][0].$or[1]).toEqual({ 'offlineOverride.regularizandoAt': { $lt: antes } });
    await repo.marcarFaltantes(B, 'pendiente', 'consumiendo');
    await repo.marcarFaltantes(B, 'consumiendo', 'asiento_pendiente', { realCost: 5 }, A);
    expect(m.updateOne.mock.calls[0][2].arrayFilters).toEqual([{ 'f.status': 'pendiente' }]);
    expect(m.updateOne.mock.calls[1][1].$set).toEqual({
      'offlineOverride.faltantes.$[f].status': 'asiento_pendiente',
      'offlineOverride.faltantes.$[f].realCost': 5,
    });
    expect(String(m.updateOne.mock.calls[1][2].arrayFilters[0]['f.productId'])).toBe(A);
    await repo.soltarRegularizacion(B);
    expect(m.updateOne.mock.calls[2][1]).toEqual({ $unset: { 'offlineOverride.regularizandoAt': 1 } });
  });

  it('lecturas: por llave, por id inválido, lista de sede, resumen de hoy y pendientes de contingencia', async () => {
    const m: any = {
      findOne: vi.fn(() => consulta(doc({ saleNumber: 'FV-1', sedeId: new Types.ObjectId(A) }))),
      find: vi.fn(() => consulta([doc({ total: 10 }), doc({ total: 5 })])),
      countDocuments: vi.fn(() => consulta(2)),
    };
    const repo = new VentaMongoRepository(m);
    expect((await repo.buscarPorLlave('k'))?.sedeId).toBe(A);
    expect(await repo.buscarPorId('x')).toBeNull();
    expect(await repo.resumenCompletadasDesde(A, new Date())).toEqual({ count: 2, total: 15 });
    expect((await repo.listarDeSede(A, 1, 10)).total).toBe(2);
    expect((await repo.pendientesDeContingencia(5)).total).toBe(2);
    expect(await repo.listarConFaltantes(A, ['pendiente'], 10)).toHaveLength(2);
    expect(await repo.listarLibresParaLiquidar([A], A, 'rappi')).toHaveLength(2);
    expect(await repo.listarConEmpaqueDesde(A, new Date(), 10)).toHaveLength(2);
  });

  it('plataforma: busca pedidos registrados y suma por plataforma', async () => {
    const m: any = {
      findOne: vi.fn(() => consulta(doc({ saleNumber: 'FV-9' }))),
      find: vi.fn(() => consulta([doc({ saleNumber: 'FV-9', platform: { externalId: 'R1' } })])),
      aggregate: vi.fn(() => consulta([{ _id: 'rappi', orders: 2, sales: 10, commissionEstimate: 1 }])),
    };
    const repo = new VentaMongoRepository(m);
    expect(await repo.buscarPedidoDePlataforma('rappi', 'R1')).toEqual({ externalId: 'R1', saleNumber: 'FV-9' });
    expect(await repo.buscarPedidosDePlataforma('rappi', ['R1'])).toEqual([{ externalId: 'R1', saleNumber: 'FV-9' }]);
    expect(await repo.listarPedidosDePlataforma({ sedeId: A, pendientes: true, limite: 5 })).toHaveLength(1);
    const t = await repo.totalesDePlataformas(A, { desde: new Date(), hasta: new Date() });
    expect(t.ventas[0]).toMatchObject({ platform: 'rappi', orders: 2 });
    expect(t.porCobrar[0]).toMatchObject({ platform: 'rappi' });
  });

  it('escrituras simples: eliminar, deshacer anulación, faltantes anulados y nota', async () => {
    const m: any = { deleteOne: vi.fn(() => consulta({})), updateOne: vi.fn(() => consulta({})) };
    const repo = new VentaMongoRepository(m);
    await repo.eliminar(A);
    await repo.deshacerAnulacion(A);
    await repo.anularFaltantesPendientes(A);
    await repo.fijarNotaAnulacion(A, { estado: 'emitida' });
    expect(m.updateOne.mock.calls[0][1]).toEqual({ $set: { status: 'completed' } });
    expect(m.updateOne.mock.calls[1][2].arrayFilters).toEqual([{ 'f.status': 'pendiente' }]);
    expect(m.updateOne.mock.calls[2][1]).toEqual({ $set: { notaAnulacion: { estado: 'emitida' } } });
  });
});

describe('DevolucionMongoRepository', () => {
  it('crear: llave repetida → ClaveDuplicadaError; lecturas básicas', async () => {
    const m: any = {
      create: vi.fn().mockRejectedValueOnce(duplicado()).mockResolvedValue(doc({ saleId: new Types.ObjectId(A) })),
      findOne: vi.fn(() => consulta(doc({ saleId: new Types.ObjectId(A) }))),
      findById: vi.fn(() => consulta(doc({}))),
      find: vi.fn(() => consulta([doc({})])),
      countDocuments: vi.fn(() => consulta(3)),
    };
    const repo = new DevolucionMongoRepository(m);
    await expect(repo.crear({} as never)).rejects.toBeInstanceOf(ClaveDuplicadaError);
    expect((await repo.crear({} as never)).saleId).toBe(A);
    expect((await repo.buscarPorLlave(A, 'k'))?.saleId).toBe(A);
    expect(await repo.buscarPorId('x')).toBeNull();
    expect(await repo.buscarPorId(A)).not.toBeNull();
    expect(await repo.listarDeVenta(A)).toHaveLength(1);
    expect(await repo.todasDeVenta(A)).toHaveLength(1);
    expect(await repo.contarDeVenta(A)).toBe(3);
    expect(await repo.listarSinNota(A)).toHaveLength(1);
  });

  it('turno: se toma con condición y se suelta solo si sigue siendo el propio', async () => {
    const m: any = { findOneAndUpdate: vi.fn(() => consulta(doc({}))), updateOne: vi.fn(() => consulta({})) };
    const repo = new DevolucionMongoRepository(m);
    const ahora = new Date();
    const hasta = new Date(ahora.getTime() + 1000);
    expect(await repo.tomarTurno(A, hasta, ahora)).not.toBeNull();
    const filtro = m.findOneAndUpdate.mock.calls[0][0];
    expect(filtro.estado).toEqual({ $in: ['en_curso', 'pendiente_caja'] });
    expect(filtro.$or).toEqual([{ procesandoHasta: null }, { procesandoHasta: { $lt: ahora } }]);
    await repo.soltarTurno(A, hasta);
    expect(m.updateOne.mock.calls[0][0].procesandoHasta).toBe(hasta);
  });

  it('actualizar separa $set y $unset; listarAbiertas filtra por sedes y pagina', async () => {
    const m: any = { updateOne: vi.fn(() => consulta({})), find: vi.fn(() => consulta([doc({})])), countDocuments: vi.fn(() => consulta(7)), deleteOne: vi.fn(() => consulta({})) };
    const repo = new DevolucionMongoRepository(m);
    await repo.actualizar(A, { stockHecho: true, notaFiscal: undefined, customerId: B });
    const upd = m.updateOne.mock.calls[0][1];
    expect(upd.$set.stockHecho).toBe(true);
    expect(String(upd.$set.customerId)).toBe(B);
    expect(upd.$unset).toEqual({ notaFiscal: '' });
    const r = await repo.listarAbiertas([A], 3, 10);
    expect(r.total).toBe(7);
    expect(m.find.mock.calls[0][0].sedeId.$in.map(String)).toEqual([A]);
    await repo.listarVaradas(new Date(), new Date(), 5);
    await repo.eliminar(A);
  });

  it('contarSinNotaPorVenta cuenta por venta', async () => {
    const m: any = { find: vi.fn(() => consulta([{ saleId: new Types.ObjectId(A) }, { saleId: new Types.ObjectId(A) }])) };
    const r = await new DevolucionMongoRepository(m).contarSinNotaPorVenta([A]);
    expect(r.get(A)).toBe(2);
  });
});

describe('Registros del modo sin conexión', () => {
  it('reclamo: el choque por número y por UUID se distinguen', async () => {
    const m: any = {
      create: vi.fn().mockRejectedValueOnce(duplicado({ keyPattern: { saleNumber: 1 } })).mockRejectedValueOnce(duplicado({ keyPattern: { _id: 1 } })),
      findById: vi.fn(() => consulta(doc({ sedeId: new Types.ObjectId(A) }))),
      find: vi.fn(() => consulta([doc({})])),
      updateOne: vi.fn(() => consulta({})),
      deleteOne: vi.fn(() => consulta({})),
    };
    const repo = new ReclamoOfflineMongoRepository(m);
    const datos = { id: 'u', sedeId: A, saleNumber: 'FVC-1', reservationId: B, userId: 'u1' };
    await expect(repo.tomar(datos)).rejects.toMatchObject({ restriccion: 'candado_offline_numero' });
    await expect(repo.tomar(datos)).rejects.toMatchObject({ restriccion: 'candado_offline_uuid' });
    expect((await repo.buscarPorId('u'))?.sedeId).toBe(A);
    expect(await repo.listarHechosDeReservas([B])).toHaveLength(1);
    await repo.marcarHecho('u', A);
    await repo.soltarEnProceso('u');
    expect(m.deleteOne).toHaveBeenCalledWith({ _id: 'u', status: 'processing' });
    await repo.eliminar('u');
  });

  it('reserva y conflicto', async () => {
    const r: any = { create: vi.fn(async () => doc({})), findOne: vi.fn(() => consulta(doc({}))), find: vi.fn(() => consulta([doc({})])) };
    const repoR = new ReservaOfflineMongoRepository(r);
    await repoR.crear({} as never);
    expect(await repoR.buscar('x', A)).toBeNull();
    expect(await repoR.buscar(B, A)).not.toBeNull();
    expect(await repoR.listarDeSede(A, 50)).toHaveLength(1);

    const c: any = { findOne: vi.fn(() => consulta(doc({}))), find: vi.fn(() => consulta([doc({})])), updateOne: vi.fn(() => consulta({})) };
    const repoC = new ConflictoOfflineMongoRepository(c);
    expect(await repoC.buscarPorId('u')).not.toBeNull();
    expect(await repoC.buscarAbierto('u')).not.toBeNull();
    expect(await repoC.listarAbiertos(A, 200)).toHaveLength(1);
    await repoC.guardarAbierto('u', { sedeId: A } as never);
    expect(c.updateOne.mock.calls[0][2]).toEqual({ upsert: true });
    await repoC.resolver('u', B, 'u1', new Date());
    expect(c.updateOne.mock.calls[1][1].$set.status).toBe('resuelto');
  });
});

describe('LiquidacionPlataformaMongoRepository', () => {
  it('tomarParaAnular es condicional; totales suman por plataforma', async () => {
    const m: any = {
      create: vi.fn(async () => doc({ sedeId: new Types.ObjectId(A) })),
      findById: vi.fn(() => consulta(doc({}))),
      find: vi.fn(() => consulta([doc({})])),
      findOneAndUpdate: vi.fn(() => consulta(doc({}))),
      updateOne: vi.fn(() => consulta({})),
      deleteOne: vi.fn(() => consulta({})),
      aggregate: vi.fn(() => consulta([{ _id: 'rappi', settlements: 1, received: 5, commission: 1, commissionIva: 0, retenciones: 0, ajustePrecio: 0 }])),
    };
    const repo = new LiquidacionPlataformaMongoRepository(m);
    await repo.crear({} as never);
    expect(await repo.buscarPorId('x')).toBeNull();
    expect(await repo.buscarPorId(A)).not.toBeNull();
    expect(await repo.listar({ sedeId: A, platform: 'rappi' })).toHaveLength(1);
    await repo.tomarParaAnular(A, 'a@x.co', new Date());
    expect(m.findOneAndUpdate.mock.calls[0][0].status).toEqual({ $in: ['active', 'voiding'] });
    await repo.marcarAnulando(A);
    await repo.marcarAnulada(A);
    await repo.eliminar(A);
    const t = await repo.totalesPorPlataforma(A, { desde: '2026-01-01', hasta: '2026-01-31' });
    expect(t[0]).toMatchObject({ platform: 'rappi', received: 5 });
    expect(m.aggregate.mock.calls[0][0][0].$match.date).toEqual({ $gte: '2026-01-01', $lte: '2026-01-31' });
  });
});

describe('Saldo a favor', () => {
  it('cliente: descontar lleva la condición de saldo y la marca en la misma escritura', async () => {
    const m: any = {
      findOneAndUpdate: vi.fn().mockReturnValueOnce(consulta(doc({}))).mockReturnValueOnce(consulta(null)).mockReturnValue(consulta(doc({}))),
      findOne: vi.fn(() => consulta(doc({ saldo: 5 }))),
      find: vi.fn(() => consulta([doc({})])),
      updateOne: vi.fn(() => consulta({})),
    };
    const repo = new SaldoFavorClienteMongoRepository(m);
    expect(await repo.descontar(A, B, 100)).toBe(true);
    const [filtro, cambio] = m.findOneAndUpdate.mock.calls[0];
    expect(filtro.saldo).toEqual({ $gte: 100 });
    expect(cambio.$inc).toEqual({ saldo: -100 });
    expect(await repo.descontar(A, B, 100)).toBe(false);
    expect((await repo.buscarPorCliente(A))?.saldo).toBe(5);
    expect(await repo.buscarPorCliente('x')).toBeNull();
    expect(await repo.estaMarcado(A, B)).toBe(true);
    expect(await repo.listar()).toHaveLength(1);
    expect(await repo.listarConMarcas(200)).toHaveLength(1);
    await repo.quitarMarcas(A, [B]);
    await repo.deshacer(A, B, 5);
  });

  it('cliente: sumar con upsert; el índice único sale como ClaveDuplicadaError', async () => {
    const m: any = {
      findOneAndUpdate: vi
        .fn()
        .mockReturnValueOnce(consulta(doc({})))
        .mockReturnValueOnce({ exec: async () => Promise.reject(duplicado()) }),
    };
    const repo = new SaldoFavorClienteMongoRepository(m);
    await repo.sumar(A, B, 50, 'Ana');
    expect(m.findOneAndUpdate.mock.calls[0][1].$set).toEqual({ customerName: 'Ana' });
    expect(m.findOneAndUpdate.mock.calls[0][2]).toMatchObject({ upsert: true });
    await expect(repo.sumar(A, B, 50)).rejects.toBeInstanceOf(ClaveDuplicadaError);
  });

  it('movimientos: reservar es idempotente por origen y el neto resta consumos', async () => {
    const m: any = {
      create: vi.fn().mockResolvedValueOnce(doc({ customerId: new Types.ObjectId(A) })).mockRejectedValueOnce(duplicado()),
      findOne: vi.fn(() => consulta(doc({}))),
      find: vi.fn(() => consulta([doc({})])),
      updateOne: vi.fn(() => consulta({})),
      deleteOne: vi.fn(() => consulta({})),
      aggregate: vi.fn(() => consulta([{ _id: new Types.ObjectId(A), neto: 7 }, { _id: null, neto: 1 }])),
    };
    const repo = new SaldoFavorMovimientoMongoRepository(m);
    const datos = { customerId: A, tipo: 'abono', amount: 1, sourceType: 's', sourceId: 'x', fecha: '2026-01-01', aplicado: false } as never;
    expect((await repo.reservar(datos))?.customerId).toBe(A);
    expect(await repo.reservar(datos)).toBeNull();
    expect(await repo.buscarPorOrigen('s', 'x', 'abono')).not.toBeNull();
    expect(await repo.listarSinAplicar(new Date(), 200)).toHaveLength(1);
    expect(await repo.listarConfirmadosAntesDe([A], new Date())).toHaveLength(1);
    await repo.confirmar(A);
    await repo.eliminar(A);
    expect(await repo.netoPorCliente()).toEqual([
      { customerId: A, neto: 7 },
      { customerId: null, neto: 1 },
    ]);
  });
});

describe('NotaSinReferenciaMongoRepository', () => {
  it('crear con llave repetida; actualizar con asignaciones; turnos', async () => {
    const m: any = {
      create: vi.fn().mockRejectedValueOnce(duplicado()).mockResolvedValue(doc({})),
      findById: vi.fn(() => consulta(doc({}))),
      findOne: vi.fn(() => consulta(doc({}))),
      find: vi.fn(() => consulta([doc({})])),
      updateOne: vi.fn(() => consulta({})),
      findOneAndUpdate: vi.fn(() => consulta(doc({}))),
      deleteOne: vi.fn(() => consulta({})),
    };
    const repo = new NotaSinReferenciaMongoRepository(m);
    await expect(repo.crear({} as never)).rejects.toBeInstanceOf(ClaveDuplicadaError);
    await repo.crear({} as never);
    expect(await repo.buscarPorId('x')).toBeNull();
    expect(await repo.buscarPorId(A)).not.toBeNull();
    expect(await repo.buscarPorLlave('k')).not.toBeNull();
    expect(await repo.listarDeSede(A, 200)).toHaveLength(1);
    expect(await repo.listarConAsignacionA(A)).toHaveLength(1);
    await repo.actualizar(A, { asignaciones: [{ saleId: B, productId: 'p', amount: 1, tax: 0 }], notaFiscal: undefined });
    const upd = m.updateOne.mock.calls[0][1];
    expect(String(upd.$set.asignaciones[0].saleId)).toBe(B);
    expect(upd.$unset).toEqual({ notaFiscal: '' });
    const ahora = new Date();
    expect(await repo.tomarTurno(A, ahora, ahora)).not.toBeNull();
    await repo.soltarTurno(A, ahora);
    expect(await repo.listarVaradas(ahora, ahora, 100)).toHaveLength(1);
    await repo.eliminar(A);
  });
});

describe('Referencias guardadas como ObjectId (el esquema las deja Mixed y no convierte)', () => {
  const esOid = (v: unknown) => v instanceof Types.ObjectId;
  const guardado = (m: any) => m.create.mock.calls[0][0];

  it('VentaMongoRepository.crear: sede, caja, cliente y los productos/lotes de líneas, componentes y faltantes', async () => {
    const m: any = { create: vi.fn(async () => doc({})) };
    await new VentaMongoRepository(m).crear({
      sedeId: A,
      customerId: B,
      cajaSessionId: B,
      orderId: A,
      offlineTurnoOrigenId: B,
      seller: { name: 'Ana', employeeId: A },
      lines: [{ productId: A, qty: 1 }],
      components: [{ productId: B, qty: 1, consumedLots: [{ lotId: A, qty: 1 }, { qty: 2 }] }],
      packaging: [{ productId: A, qty: 1 }],
      delivery: { zoneId: B },
      offlineOverride: { faltantes: [{ productId: A, qty: 1, status: 'pendiente' }] },
    } as never);
    const v = guardado(m);
    for (const ref of [v.sedeId, v.customerId, v.cajaSessionId, v.orderId, v.offlineTurnoOrigenId, v.seller.employeeId])
      expect(esOid(ref)).toBe(true);
    expect(esOid(v.lines[0].productId)).toBe(true);
    expect(esOid(v.components[0].productId)).toBe(true);
    expect(esOid(v.components[0].consumedLots[0].lotId)).toBe(true);
    expect(v.components[0].consumedLots[1].lotId).toBeUndefined();
    expect(esOid(v.packaging[0].productId)).toBe(true);
    expect(esOid(v.delivery.zoneId)).toBe(true);
    expect(esOid(v.offlineOverride.faltantes[0].productId)).toBe(true);
    // Lo que no es referencia queda como estaba.
    expect(v.seller.name).toBe('Ana');
  });

  it('CuentaMongoRepository.crear y DevolucionMongoRepository.crear', async () => {
    const m: any = { create: vi.fn(async () => doc({})) };
    await new CuentaMongoRepository(m).crear({ sedeId: A, lines: [{ productId: B }], restaurantOrderId: B } as never);
    const c = guardado(m);
    expect([c.sedeId, c.restaurantOrderId, c.lines[0].productId].every(esOid)).toBe(true);

    const d: any = { create: vi.fn(async () => doc({})) };
    await new DevolucionMongoRepository(d).crear({
      saleId: A,
      sedeId: B,
      customerId: A,
      lines: [{ productId: B }],
      components: [{ productId: A }],
    } as never);
    const r = guardado(d);
    expect([r.saleId, r.sedeId, r.customerId, r.lines[0].productId, r.components[0].productId].every(esOid)).toBe(true);
  });

  it('LiquidacionPlataformaMongoRepository.crear y NotaSinReferenciaMongoRepository.crear', async () => {
    const l: any = { create: vi.fn(async () => doc({})) };
    await new LiquidacionPlataformaMongoRepository(l).crear({ sedeId: A, saleIds: [A, B] } as never);
    expect(esOid(guardado(l).sedeId) && guardado(l).saleIds.every(esOid)).toBe(true);

    const n: any = { create: vi.fn(async () => doc({})) };
    await new NotaSinReferenciaMongoRepository(n).crear({ sedeId: A, customerId: B } as never);
    expect(esOid(guardado(n).sedeId) && esOid(guardado(n).customerId)).toBe(true);
  });
});

describe('VentaMongoRepository · ventas de un lote', () => {
  it('filtra por el lote y las sedes como ObjectId, recientes primero', async () => {
    const lote = new Types.ObjectId();
    const sede = new Types.ObjectId();
    const limit = vi.fn(() => ({ exec: () => Promise.resolve([]) }));
    const sort = vi.fn(() => ({ limit }));
    const find = vi.fn(() => ({ sort }));
    await new VentaMongoRepository({ find } as any).listarQueConsumieronLote(String(lote), [String(sede)], 500);
    const filtro = (find.mock.calls[0] as any)[0];
    expect(filtro['components.consumedLots.lotId']).toBeInstanceOf(Types.ObjectId);
    expect(String(filtro['components.consumedLots.lotId'])).toBe(String(lote));
    expect(filtro.sedeId.$in[0]).toBeInstanceOf(Types.ObjectId);
    expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(limit).toHaveBeenCalledWith(500);
  });
});

describe('VentaMongoRepository · completadas del rango (finanzas)', () => {
  const consulta = () => {
    const select = vi.fn(() => ({ exec: () => Promise.resolve([]) }));
    const find = vi.fn(() => ({ select }));
    return { find, select };
  };

  it('filtra por completadas, rango [desde, hasta) y sedes como ObjectId, con los campos de la vista', async () => {
    const sede = new Types.ObjectId();
    const m = consulta();
    const desde = new Date('2026-10-01');
    const hasta = new Date('2026-11-01');
    await new VentaMongoRepository(m as any).listarCompletadasDelRango(
      { desde, hasta, sedeIds: [String(sede)] },
      'costos',
    );
    const filtro = (m.find.mock.calls[0] as any)[0];
    expect(filtro.status).toBe('completed');
    expect(filtro.createdAt).toEqual({ $gte: desde, $lt: hasta });
    expect(filtro.sedeId.$in[0]).toBeInstanceOf(Types.ObjectId);
    expect(m.select).toHaveBeenCalledWith('components.cost');
  });

  it('sin sedes (null) no filtra por sede; una lista vacía no ve nada', async () => {
    const m = consulta();
    const repo = new VentaMongoRepository(m as any);
    const rango = { desde: new Date(), hasta: new Date() };
    await repo.listarCompletadasDelRango({ ...rango, sedeIds: null }, 'total');
    await repo.listarCompletadasDelRango({ ...rango, sedeIds: [] }, 'total');
    expect((m.find.mock.calls[0] as any)[0].sedeId).toBeUndefined();
    expect((m.find.mock.calls[1] as any)[0].sedeId).toEqual({ $in: [] });
  });
});
