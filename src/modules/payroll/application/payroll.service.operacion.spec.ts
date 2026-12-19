import { describe, it, expect, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: {
      createForClass: () => ({ index: () => undefined, pre: () => undefined }),
    },
  };
});

import { PayrollService } from './payroll.service';
import { PayrollController } from '../infrastructure/payroll.controller';
import { DEFAULT_PAYROLL_SETTINGS } from '../domain/payroll.constants';
import {
  corridasEnMemoria,
  deduccionesEnMemoria,
  liquidacionesEnMemoria,
  nuevoIdDePrueba,
  novedadesEnMemoria,
  parametrosEnMemoria,
} from '../testing/repositorios-en-memoria.test';
import { empleadosEnMemoria } from '../../employees/testing/repositorios-en-memoria.test';
import { TenantContext } from '../../../shared/tenancy/tenant-context';
import { CreateRunDto } from './dto/create-run.dto';
import { CreateDeductionDto } from './dto/deduction.dto';
import { LiquidacionDto } from './dto/liquidacion.dto';
import { PreviewPayrollDto } from './dto/preview-payroll.dto';

/**
 * Ítem 5.4: la operación de la nómina alrededor del cálculo (que ya prueban
 * payroll-calc, turnos-classify y liquidacion-calc): ajustes, simulación,
 * corridas, recálculo, consumos, liquidación, cierre, borrado y la colilla
 * por correo. Cada error de aquí es un pago mal hecho a una persona.
 *
 * Constructor: settings, corridas, employees, attendance, sedes, deductions, mail,
 * params, ledgerPosting.
 */
const DUENA = { email: 'duena@x.co', role: 'owner', permissions: [], sedeIds: [] } as any;
const SEDE = nuevoIdDePrueba();

function empleado(over: Record<string, unknown> = {}) {
  return {
    id: 'e1',
    firstName: 'Ana',
    lastName: 'Ruiz',
    docNumber: '1020',
    salary: 2_000_000,
    salaryType: 'ordinario',
    contractType: 'indefinido',
    hireDate: '2025-01-01',
    email: 'ana@x.co',
    sedeId: SEDE,
    ...over,
  };
}

function armar(o: {
  emp?: Record<string, unknown> | null;
  emps?: Record<string, unknown>[];
  run?: Record<string, any> | null;
  existente?: unknown;
  aprobadas?: { id: string; employeeId: string; amount: number; concept: string }[];
  /** Cuántas deducciones cambia cada intento de aplicar a la corrida (agotada la lista, las que de verdad estén aprobadas). */
  aplicadas?: number[];
  deduccion?: Record<string, any> | null;
  nominaEl?: Record<string, any>[];
  aplicadaVenta?: (Record<string, unknown> | null)[];
  /** `null` = todavía no hay parámetros guardados. */
  settingsDoc?: Record<string, any> | null;
} = {}) {
  const settings = parametrosEnMemoria(o.settingsDoc ?? {});
  if (o.settingsDoc === null) settings.obtener.mockResolvedValue(null as never);
  const settingsDoc = settings.fila as Record<string, any>;
  const runs = corridasEnMemoria(o.run ? [o.run as never] : []);
  if (o.existente) runs.buscarPorPeriodoCobertura.mockResolvedValue(o.existente as never);
  const filasEmpleados = o.emps ?? (o.emp === null ? [] : [o.emp ?? empleado()]);
  const employees = empleadosEnMemoria(filasEmpleados as never);
  const attendance = { listarTurnos: async () => [] };
  const sedes = { findOrFail: async () => ({ name: 'Centro', businessName: 'Panadería SAS', nit: '900' }) };
  const deductions = deduccionesEnMemoria([
    ...(o.aprobadas ?? []).map((d) => ({ ...d, status: 'approved' as const })),
    ...(o.deduccion ? [o.deduccion as never] : []),
  ]);
  for (const cambiadas of o.aplicadas ?? []) deductions.aplicarACorrida.mockResolvedValueOnce(cambiadas);
  for (const v of o.aplicadaVenta ?? []) deductions.buscarAplicadaDeVenta.mockResolvedValueOnce(v as never);
  // Falso del modelo de nómina electrónica (aún de einvoicing): aplica los filtros de igualdad que usa la consulta.
  const nominaElectronica = {
    find: vi.fn((f: Record<string, any>) => {
      const rows = (o.nominaEl ?? []).filter(
        (d) =>
          String(d.empleado?.employeeId) === String(f['empleado.employeeId']) &&
          d.emisor?.nitNorm === f['emisor.nitNorm'] &&
          d.periodo === f.periodo &&
          f.tipoXml.$in.includes(d.tipoXml) &&
          d.dianStatus === f.dianStatus,
      );
      const q: any = { select: () => q, lean: () => q, exec: () => Promise.resolve(rows) };
      return q;
    }),
  };
  const mail = { sendPayslip: vi.fn(async () => ({ sent: true, id: 'm1' })) };
  const params = {
    number: async (_k: string, fb: number) => fb,
    resolve: async () => {
      throw new Error('sin parámetro');
    },
  };
  const ledgerPosting = { postPayrollRun: vi.fn(async () => undefined) };
  const service = new PayrollService(
    settings as any,
    runs as any,
    employees as any,
    attendance as any,
    sedes as any,
    deductions as any,
    mail as any,
    params as any,
    ledgerPosting as any,
    nominaElectronica as any,
    liquidacionesEnMemoria() as any,
    novedadesEnMemoria() as any,
  );
  return { service, settings, runs, deductions, mail, ledgerPosting, settingsDoc, nominaElectronica, employees };
}

function corrida(over: Record<string, unknown> = {}) {
  return {
    id: nuevoIdDePrueba(),
    period: '2026-09',
    label: 'Septiembre',
    coverage: 'all',
    status: 'borrador',
    slips: [
      {
        employeeId: 'e1',
        employeeName: 'Ana Ruiz',
        docNumber: '1020',
        sedeId: SEDE,
        salarioBase: 2_000_000,
        netoPagar: 1_840_000,
        otrasDeduccionesDetalle: [],
        breakdown: undefined as unknown,
      },
    ],
    ...over,
  };
}

describe('PayrollService · ajustes y simulación', () => {
  it('sin ajustes guardados los crea con los valores de ley', async () => {
    const { service, settings } = armar({ settingsDoc: null });
    await service.getSettings();
    expect(settings.crear).toHaveBeenCalledWith(expect.objectContaining({ smmlv: DEFAULT_PAYROLL_SETTINGS.smmlv }));
  });

  it('responder la exoneración la deja confirmada', async () => {
    const { service, settingsDoc, settings } = armar({ settingsDoc: { exoneracionConfirmada: false } });
    await service.updateSettings({ empresaExoneradaAportes: false, confirmarExoneracion: true } as never);
    expect(settingsDoc!.exoneracionConfirmada).toBe(true);
    expect(settingsDoc!.empresaExoneradaAportes).toBe(false);
    expect(settingsDoc!.confirmarExoneracion).toBeUndefined();
    expect(settings.actualizar).toHaveBeenCalled();
  });

  it('guardar Ajustes con empresaExoneradaAportes no confirma la exoneración (ítem 1.15)', async () => {
    const { service, settingsDoc } = armar({ settingsDoc: { exoneracionConfirmada: false } });
    await service.updateSettings({ empresaExoneradaAportes: true, smmlv: 1_423_500 } as never);
    expect(settingsDoc!.empresaExoneradaAportes).toBe(true);
    expect(settingsDoc!.exoneracionConfirmada).toBe(false);
  });

  it('confirmar sin decir si está exonerada se rechaza', async () => {
    const { service, settingsDoc, settings } = armar({ settingsDoc: { exoneracionConfirmada: false } });
    await expect(
      service.updateSettings({ confirmarExoneracion: true } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(settingsDoc!.exoneracionConfirmada).toBe(false);
    expect(settings.actualizar).not.toHaveBeenCalled();
  });

  it('simula con el salario del expediente o con uno a mano', async () => {
    const porEmpleado = await armar().service.preview({ employeeId: 'e1', period: '2026-09' } as never);
    expect(porEmpleado.input).toMatchObject({ employeeName: 'Ana Ruiz', salarioBase: 2_000_000, diasTrabajados: 30 });
    expect(porEmpleado.breakdown.netoPagar).toBeGreaterThan(0);

    const aMano = await armar().service.preview({ salarioBase: 1_500_000, diasTrabajados: 15 } as never);
    expect(aMano.input.diasTrabajados).toBe(15);
  });

  it('no simula sin salario', async () => {
    await expect(armar({ emp: null }).service.preview({ employeeId: 'e1' } as never)).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      armar({ emp: empleado({ salary: 0 }) }).service.preview({ employeeId: 'e1' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(armar().service.preview({} as never)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('las novedades de Turnos salen del período pedido', async () => {
    const n = await armar().service.novedadesTurnos('e1', '2026-09-01', '2026-09-30');
    expect(n.diasTrabajados).toBe(0);
  });
});

describe('PayrollService · corridas', () => {
  it('la cobertura por sede exige la sede', async () => {
    await expect(
      armar().service.createRun({ period: '2026-09', coverage: 'sede' } as never, DUENA),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('no repite una corrida del mismo período y cobertura', async () => {
    await expect(
      armar({ existente: { id: 'r' } }).service.createRun({ period: '2026-09' } as never, DUENA),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('sin empleados con salario no hay corrida', async () => {
    await expect(
      armar({ emps: [] }).service.createRun({ period: '2026-09' } as never, DUENA),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('respeta el cupo de empleados del plan', async () => {
    const emps = Array.from({ length: 11 }, (_, i) => empleado({ id: `e${i}` }));
    const { service } = armar({ emps });
    await expect(
      TenantContext.run({ businessId: 'b', dbName: 'biz_b', plan: 'control' } as never, () =>
        service.createRun({ period: '2026-09' } as never, DUENA),
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ quota: 'payrollEmployees' }) });
  });

  it('descuenta los consumos aprobados y los amarra a la corrida', async () => {
    const aprobadas = [{ id: nuevoIdDePrueba(), employeeId: 'e1', amount: 30_000, concept: 'almuerzos' }];
    const { service, runs } = armar({ aprobadas });
    await service.createRun({ period: '2026-09', coverage: 'sede', sedeId: SEDE } as never, DUENA);
    const creada = runs.crear.mock.calls[0]![0] as any;
    expect(creada.sedeId).toBe(SEDE);
    expect(creada.slips[0].otrasDeduccionesDetalle).toEqual([{ concept: 'almuerzos', amount: 30_000 }]);
  });

  it('si un consumo cambió mientras se generaba, la corrida no queda a medias', async () => {
    const aprobadas = [{ id: nuevoIdDePrueba(), employeeId: 'e1', amount: 30_000, concept: 'x' }];
    const { service, runs } = armar({ aprobadas, aplicadas: [0] });
    await expect(service.createRun({ period: '2026-09' } as never, DUENA)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(runs.eliminar).toHaveBeenCalled();
  });

  it('recalcula solo en borrador, y reintenta si un consumo cambió en el camino', async () => {
    const cerrada = corrida({ status: 'cerrada' });
    await expect(armar({ run: cerrada }).service.recalcRun(cerrada.id, DUENA)).rejects.toBeInstanceOf(BadRequestException);

    const aprobadas = [{ id: nuevoIdDePrueba(), employeeId: 'e1', amount: 10_000, concept: 'x' }];
    const run = corrida({ coverage: 'sede', sedeId: SEDE });
    // El primer intento de aplicar choca (otra corrida se adelantó) y el segundo sí lo toma.
    const { service, runs } = armar({ run, aprobadas, aplicadas: [0] });
    await service.recalcRun(run.id, DUENA);
    expect(runs.reemplazarCalculo).toHaveBeenCalled();
  });

  it('lista, cierra y borra corridas con sus reglas', async () => {
    await expect(armar().service.listRuns()).resolves.toEqual([]);
    await expect(armar({ run: null }).service.getRun(nuevoIdDePrueba())).rejects.toBeInstanceOf(NotFoundException);
    const c1 = corrida({ status: 'cerrada' });
    await expect(armar({ run: c1 }).service.closeRun(c1.id)).rejects.toBeInstanceOf(BadRequestException);
    const c2 = corrida({ status: 'cerrada' });
    await expect(armar({ run: c2 }).service.removeRun(c2.id)).rejects.toBeInstanceOf(BadRequestException);

    const run = corrida();
    const { service, deductions, runs } = armar({ run });
    await service.removeRun(run.id);
    expect(deductions.soltarDeCorrida).toHaveBeenCalledWith(run.id);
    expect(runs.eliminar).toHaveBeenCalledWith(run.id);
  });
});

describe('PayrollService · colilla por correo', () => {
  it('el desprendible tiene que estar en la corrida', async () => {
    const run = corrida();
    await expect(armar({ run }).service.sendSlip(run.id, 'otro')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('sin correo en el expediente no envía', async () => {
    const sinCorreo = corrida();
    const r = await armar({ run: sinCorreo, emp: empleado({ email: '' }) }).service.sendSlip(sinCorreo.id, 'e1');
    expect(r).toEqual({ sent: false, error: expect.stringContaining('correo') });
  });

  it('genera el PDF con los datos de la sede y lo envía', async () => {
    const { service: s0 } = armar();
    const { breakdown } = await s0.preview({ salarioBase: 2_000_000 } as never);
    const run = corrida();
    run.slips[0]!.breakdown = breakdown;
    const { service, mail } = armar({ run });
    const r = await service.sendSlip(run.id, 'e1');
    expect(r).toMatchObject({ sent: true, email: 'ana@x.co' });
    const msg = (mail.sendPayslip.mock.calls[0] as any)[0];
    expect(msg).toMatchObject({ employerName: 'Panadería SAS', filename: 'comprobante-nomina-2026-09-1020.pdf' });
    expect(msg.pdf.subarray(0, 4).toString()).toBe('%PDF');
  });

  describe('nómina electrónica del desprendible', () => {
    const eid = new Types.ObjectId();
    const NIT = '900';
    const doc = (o: Record<string, any>) => ({
      _id: new Types.ObjectId(),
      empleado: { employeeId: eid },
      emisor: { nitNorm: NIT },
      periodo: '2026-09',
      dianStatus: 'accepted',
      tipoXml: '102',
      ...o,
    });
    const cune = (nominaEl: Record<string, any>[]) =>
      (armar({ nominaEl }).service as any).nominaAceptada(eid.toHexString(), '2026-09', NIT);

    it('un 102 aceptado se cita', async () => {
      expect(await cune([doc({ fullNumber: 'NE1', cune: 'c102' })])).toEqual({ numero: 'NE1', cune: 'c102' });
    });

    it('cadena 102→103: devuelve el 103 y no el 102 superado', async () => {
      const d102 = doc({ fullNumber: 'NE1', cune: 'c102', superado: true });
      const d103 = doc({ tipoXml: '103', tipoNota: 1, raizId: d102._id, fullNumber: 'NE2', cune: 'c103' });
      expect(await cune([d102, d103])).toEqual({ numero: 'NE2', cune: 'c103' });
    });

    it('con cierre pendiente (102 aún sin superar) también devuelve el 103', async () => {
      const d102 = doc({ fullNumber: 'NE1', cune: 'c102' });
      const d103 = doc({ tipoXml: '103', tipoNota: 1, raizId: d102._id, fullNumber: 'NE2', cune: 'c103', pendienteCierrePredecesor: true });
      expect(await cune([d102, d103])).toEqual({ numero: 'NE2', cune: 'c103' });
      expect(await cune([d103, d102])).toEqual({ numero: 'NE2', cune: 'c103' });
    });

    it('tras un Eliminar aceptado (aunque el cierre esté pendiente) no cita nada', async () => {
      const d102 = doc({ fullNumber: 'NE1', cune: 'c102' });
      const del = doc({ tipoXml: '103', tipoNota: 2, raizId: d102._id, fullNumber: 'NE2', cune: 'c103', pendienteCierrePredecesor: true });
      expect(await cune([d102, del])).toBeUndefined();
    });

    it('un 102 nuevo tras eliminar la cadena anterior sí se cita', async () => {
      const viejo = doc({ fullNumber: 'NE1', cune: 'c1', superado: true });
      const del = doc({ tipoXml: '103', tipoNota: 2, raizId: viejo._id, fullNumber: 'NE2', cune: 'c2' });
      const nuevo = doc({ fullNumber: 'NE3', cune: 'c3' });
      expect(await cune([viejo, del, nuevo])).toEqual({ numero: 'NE3', cune: 'c3' });
    });

    it('filtra por el NIT del emisor: no ve el CUNE de otro NIT', async () => {
      const otro = doc({ emisor: { nitNorm: '800999888' }, fullNumber: 'NX1', cune: 'cx' });
      const mio = doc({ fullNumber: 'NE1', cune: 'c102' });
      expect(await cune([otro, mio])).toEqual({ numero: 'NE1', cune: 'c102' });
      expect(await cune([otro])).toBeUndefined();
    });

    it('con varios candidatos elige de forma determinista por _id descendente', async () => {
      const a = doc({ _id: new Types.ObjectId('000000000000000000000001'), tipoXml: '103', tipoNota: 1, fullNumber: 'A', cune: 'a' });
      const b = doc({ _id: new Types.ObjectId('000000000000000000000002'), tipoXml: '103', tipoNota: 1, fullNumber: 'B', cune: 'b' });
      expect(await cune([a, b])).toEqual({ numero: 'B', cune: 'b' });
      expect(await cune([b, a])).toEqual({ numero: 'B', cune: 'b' });
    });

    it('sendSlip consulta con el NIT normalizado de la sede', async () => {
      const { service: s0 } = armar();
      const { breakdown } = await s0.preview({ salarioBase: 2_000_000 } as never);
      const run = corrida();
      run.slips[0]!.employeeId = eid.toHexString();
      run.slips[0]!.breakdown = breakdown;
      const { service, nominaElectronica } = armar({ run, nominaEl: [], emp: empleado({ id: eid.toHexString() }) });
      await service.sendSlip(run.id, eid.toHexString());
      expect(nominaElectronica.find).toHaveBeenCalledWith(
        expect.objectContaining({ 'emisor.nitNorm': NIT, periodo: '2026-09' }),
      );
    });
  });
});

describe('PayrollService · consumos', () => {
  it('nace pendiente y redondeado a peso', async () => {
    const { service, deductions } = armar();
    await service.createDeduction({ employeeId: 'e1', concept: 'almuerzo', amount: 12_000 } as never, DUENA);
    expect(deductions.crear).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'pending', amount: 12_000, source: 'manual', sedeId: SEDE }),
    );
    await expect(
      armar({ emp: null }).service.createDeduction({ employeeId: 'x', concept: 'c', amount: 1 } as never, DUENA),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('solo se aprueba o rechaza lo pendiente', async () => {
    const pendiente = { id: nuevoIdDePrueba(), status: 'pending' };
    expect((await armar({ deduccion: pendiente }).service.approveDeduction(pendiente.id, DUENA)).status).toBe('approved');
    const otra = { id: nuevoIdDePrueba(), status: 'pending' };
    expect((await armar({ deduccion: otra }).service.rejectDeduction(otra.id, DUENA)).status).toBe('rejected');
    for (const m of ['approveDeduction', 'rejectDeduction'] as const) {
      const aplicada = { id: nuevoIdDePrueba(), status: 'applied' };
      await expect(armar({ deduccion: aplicada }).service[m](aplicada.id, DUENA)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    await expect(armar({ deduccion: null }).service.approveDeduction(nuevoIdDePrueba(), DUENA)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('anular la venta cancela su consumo, salvo que ya se haya descontado', async () => {
    await expect(armar().service.cancelSaleDeduction('v1')).resolves.toBeUndefined();
    await expect(
      armar({ aplicadaVenta: [{ appliedPeriod: '2026-09' }] }).service.cancelSaleDeduction('v1'),
    ).rejects.toThrow(/ya se descontó en la nómina 2026-09/);
    await expect(
      armar({ aplicadaVenta: [null, { appliedPeriod: '2026-10' }] }).service.cancelSaleDeduction('v1'),
    ).rejects.toThrow(/acaba de entrar/);
    const { service, deductions } = armar();
    await service.restoreSaleDeduction('v1');
    expect(deductions.restaurarDeVenta).toHaveBeenCalledWith('v1');
  });

  it('lista con filtros de empleado y estado', async () => {
    const { service, deductions } = armar();
    await service.listDeductions({ employeeId: 'e1', status: 'approved' });
    expect(deductions.listar).toHaveBeenCalledWith({ sedeIds: null, employeeId: 'e1', status: 'approved' });
  });
});

describe('PayrollService · liquidación del contrato', () => {
  const base = { fechaFin: '2026-09-30', motivo: 'renuncia' };

  it('toma salario, contrato e ingreso del expediente', async () => {
    const r = await armar().service.liquidacion({ ...base, employeeId: 'e1' } as never);
    expect(r.input).toMatchObject({ employeeName: 'Ana Ruiz', fechaInicio: '2025-01-01', contractType: 'indefinido' });
    expect(r.breakdown).toBeTruthy();
  });

  it('rechaza datos incompletos o fechas al revés', async () => {
    const s = armar().service;
    await expect(armar({ emp: null }).service.liquidacion({ ...base, employeeId: 'x' } as never)).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      armar({ emp: empleado({ salary: 0 }) }).service.liquidacion({ ...base, employeeId: 'e1' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.liquidacion({ ...base } as never)).rejects.toThrow(/salario base/);
    await expect(s.liquidacion({ ...base, salarioBase: 1_500_000 } as never)).rejects.toThrow(/fecha de inicio/);
    await expect(
      s.liquidacion({ ...base, salarioBase: 1_500_000, fechaInicio: '2026-10-01' } as never),
    ).rejects.toThrow(/posterior/);
  });
});

describe('PayrollController', () => {
  it('pasa cada petición al servicio con el usuario', async () => {
    const run = corrida();
    const deduccion = { id: nuevoIdDePrueba(), status: 'pending' };
    const { service } = armar({ run, deduccion });
    const c = new PayrollController(service, {} as any, {} as any);
    const id = run.id;
    await c.getSettings();
    await c.updateSettings({} as never);
    await c.preview({ salarioBase: 1_500_000 } as never, DUENA);
    expect(() => c.novedadesTurnos('', '', '', DUENA)).toThrow(BadRequestException);
    await c.novedadesTurnos('e1', '2026-09-01', '2026-09-30', DUENA);
    await c.liquidacion({ salarioBase: 1, fechaInicio: '2026-01-01', fechaFin: '2026-02-01', motivo: 'renuncia' } as never, DUENA);
    await c.listRuns(DUENA);
    await c.getRun(id, DUENA);
    await c.listDeductions(undefined, undefined, DUENA);
    await c.createDeduction({ employeeId: 'e1', concept: 'c', amount: 1 } as never, DUENA);
    await c.approveDeduction(deduccion.id, DUENA);
    await expect(c.rejectDeduction(deduccion.id, DUENA)).rejects.toBeInstanceOf(BadRequestException);
    await expect(c.sendSlip(id, 'e1', DUENA)).rejects.toBeTruthy();
    await expect(c.recalcRun(id, DUENA)).resolves.toBeTruthy();
    await expect(c.createRun({ period: '2026-08' } as never, DUENA)).resolves.toBeTruthy();
    await expect(c.closeRun(id, {} as never, DUENA)).resolves.toBeTruthy();
    run.status = 'borrador';
    await expect(c.removeRun(id, DUENA)).resolves.toEqual({ ok: true });
  });
});

describe('DTO de nómina', () => {
  const props = <T extends object>(clase: new () => T, datos: object) =>
    validateSync(plainToInstance(clase, datos)).map((e) => e.property);

  it('validan período, montos, fechas y motivos', () => {
    expect(props(CreateRunDto, { period: '2026-9', coverage: 'todas' })).toEqual(['period', 'coverage']);
    expect(props(CreateDeductionDto, { employeeId: 'x', concept: '', amount: 0 })).toEqual([
      'employeeId',
      'concept',
      'amount',
    ]);
    expect(props(LiquidacionDto, { fechaFin: '30/09/2026', motivo: 'despido' })).toEqual(['fechaFin', 'motivo']);
    expect(props(PreviewPayrollDto, { salarioBase: -1 })).toContain('salarioBase');
  });
});
