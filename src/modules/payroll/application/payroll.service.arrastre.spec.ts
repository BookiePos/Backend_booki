import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';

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
import {
  corridasEnMemoria,
  deduccionesEnMemoria,
  liquidacionesEnMemoria,
  nuevoIdDePrueba,
  parametrosEnMemoria,
} from '../testing/repositorios-en-memoria.test';
import { empleadosEnMemoria } from '../../employees/testing/repositorios-en-memoria.test';
import {
  lineasNominaCausada,
  type PartesNomina,
} from '../../core-ledger/application/ledger-posting.service';
import { ACC } from '../../core-ledger/domain/ledger.constants';

/**
 * Ítem 1.9: el neto negativo de una colilla queda a cargo del empleado en la
 * 1365. El cierre lo arrastra como deducción a la nómina siguiente, que al
 * descontarlo cancela la 1365 (no la 1305 del fiado ni la 2370 de terceros).
 *
 * Las deducciones y las corridas viven en repositorios en memoria que aplican
 * las mismas transiciones que los de Mongo, para probar el ciclo completo.
 */
const DUENA = { email: 'duena@x.co', role: 'owner', permissions: [], sedeIds: [] } as any;
const SEDE = nuevoIdDePrueba();

type Doc = Record<string, any>;

function slip(employeeId: string, netoPagar: number, extra: Doc = {}) {
  return {
    employeeId,
    employeeName: employeeId === 'e1' ? 'Ana Ruiz' : 'Beto Gil',
    docNumber: '1020',
    sedeId: SEDE,
    salarioBase: 2_000_000,
    netoPagar,
    otrasDeduccionesDetalle: [],
    breakdown: undefined as unknown,
    ...extra,
  };
}

function corrida(over: Doc = {}) {
  return {
    id: nuevoIdDePrueba(),
    period: '2026-09',
    coverage: 'all',
    status: 'borrador',
    createdByEmail: 'duena@x.co',
    slips: [slip('e1', 1_000_000)],
    ...over,
  };
}

/** Empleado con turno de lunes a sábado todo el período (paga el mes). */
function turnosDelMes(period: string) {
  const [y, m] = period.split('-').map(Number) as [number, number];
  const fin = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const out: Doc[] = [];
  for (let d = 1; d <= fin; d++) {
    const f = new Date(Date.UTC(y, m - 1, d));
    if (f.getUTCDay() === 0) continue;
    out.push({ employeeId: 'e1', workDate: f.toISOString().slice(0, 10), checkIn: '08:00', checkOut: '15:00' });
  }
  return out;
}

function armar(o: { run?: Doc | null; deducciones?: Doc[] } = {}) {
  const runs = corridasEnMemoria(o.run ? [o.run as never] : []);
  const creadas = runs.filas;
  const empleado = {
    id: 'e1',
    firstName: 'Ana',
    lastName: 'Ruiz',
    docNumber: '1020',
    salary: 2_000_000,
    salaryType: 'ordinario',
    sedeId: SEDE,
  };
  const employees = empleadosEnMemoria([empleado as never]);
  const attendance = { listarTurnos: vi.fn(async () => turnosDelMes('2026-10') as never[]) };
  const deductions = deduccionesEnMemoria((o.deducciones ?? []) as never);
  const params = {
    number: async (_k: string, fb: number) => fb,
    resolve: async () => {
      throw new Error('sin parámetro');
    },
  };
  const ledgerPosting = { postPayrollRun: vi.fn(async (_x: { partes: PartesNomina }) => undefined) };
  const service = new PayrollService(
    parametrosEnMemoria() as any,
    runs as any,
    employees as any,
    attendance as any,
    {} as any,
    deductions as any,
    {} as any,
    params as any,
    ledgerPosting as any,
    {} as any,
    liquidacionesEnMemoria() as any,
    { listarActivasQueTocan: async () => [] } as any,
  );
  return { service, runs, deductions, ledgerPosting, creadas };
}

const arrastres = (deductions: ReturnType<typeof deduccionesEnMemoria>) =>
  deductions.filas.filter((d) => d.source === 'arrastre');

describe('PayrollService · arrastre del saldo a cargo (1365)', () => {
  let run: ReturnType<typeof corrida>;
  beforeEach(() => {
    run = corrida({ slips: [slip('e1', -50_000), slip('e2', 900_000)] });
  });

  it('neto negativo: al cerrar crea el arrastre aprobado para el período siguiente', async () => {
    const { service, deductions } = armar({ run });
    await service.closeRun(run.id);

    const a = arrastres(deductions);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({
      employeeId: 'e1',
      source: 'arrastre',
      sourceId: run.id,
      amount: 50_000,
      status: 'approved',
      concept: 'Saldo a cargo de nómina 2026-09',
      date: '2026-10-01',
    });
    expect(run.status).toBe('cerrada');
  });

  it('diciembre arrastra a enero del año siguiente', async () => {
    run = corrida({ period: '2026-12', slips: [slip('e1', -10_000), slip('e2', 500_000)] });
    const { service, deductions } = armar({ run });
    await service.closeRun(run.id);
    expect(arrastres(deductions)[0]!.date).toBe('2027-01-01');
  });

  it('cerrar dos veces (o reintentar un cierre que falló) no lo duplica', async () => {
    const { service, deductions, runs } = armar({ run });
    runs.cerrar.mockRejectedValueOnce(new Error('se cayó la base'));
    await expect(service.closeRun(run.id)).rejects.toThrow('se cayó la base');
    run.status = 'borrador';
    await service.closeRun(run.id);
    await expect(service.closeRun(run.id)).rejects.toBeInstanceOf(BadRequestException);

    expect(arrastres(deductions)).toHaveLength(1);
  });

  it('la nómina siguiente lo descuenta y el asiento lo cancela contra la 1365', async () => {
    const origen = armar({ run });
    await origen.service.closeRun(run.id);
    const pendiente = arrastres(origen.deductions);

    // Nómina de octubre: toma el arrastre aprobado.
    const sig = armar({ deducciones: pendiente.map(({ id: _i, _id, ...d }) => d) });
    const creada = await sig.service.createRun({ period: '2026-10' } as never, DUENA);
    const colilla = (creada as any).slips[0];
    expect(colilla.otrasDeduccionesDetalle).toEqual([
      { concept: 'Saldo a cargo de nómina 2026-09', amount: 50_000, source: 'arrastre' },
    ]);
    expect(colilla.breakdown.deducciones.otras).toBe(50_000);
    expect(arrastres(sig.deductions)[0]).toMatchObject({ status: 'applied', appliedPeriod: '2026-10' });

    // Cierre de octubre: el arrastre va a la 1365, no a la 1305 ni a la 2370.
    const runOct = { ...(creada as any) };
    const cierre = armar({ run: runOct, deducciones: sig.deductions.filas });
    await cierre.service.closeRun(runOct.id);
    const partes = cierre.ledgerPosting.postPayrollRun.mock.calls[0]![0].partes;
    expect(partes).toMatchObject({ arrastre: 50_000, fiado: 0, otrasDeducciones: 0, saldoACargoEmpleados: 0 });

    const lines = lineasNominaCausada(partes);
    const suma = (lado: 'debit' | 'credit') => lines.reduce((s, l) => s + (l[lado] ?? 0), 0);
    expect(suma('debit')).toBe(suma('credit'));
    expect(lines.filter((l) => l.accountCode === ACC.CXC_TRABAJADORES)).toEqual([
      expect.objectContaining({ credit: 50_000 }),
    ]);
    expect(lines.some((l) => l.accountCode === ACC.CLIENTES)).toBe(false);
    expect(lines.some((l) => l.memo === 'Deducciones de nómina a favor de terceros')).toBe(false);
    // Octubre ya no deja saldo: no hay arrastre nuevo.
    expect(arrastres(cierre.deductions)).toHaveLength(1);
  });

  it('borrar o recalcular la corrida de origen anula el arrastre', async () => {
    // Un cierre que falló después de crear el arrastre deja la corrida en borrador.
    const { service, deductions, runs } = armar({ run });
    runs.cerrar.mockRejectedValueOnce(new Error('falla'));
    await expect(service.closeRun(run.id)).rejects.toThrow();
    run.status = 'borrador';
    expect(arrastres(deductions)[0]!.status).toBe('approved');

    await service.removeRun(run.id);
    expect(arrastres(deductions)[0]!.status).toBe('cancelled');
    expect(runs.eliminar).toHaveBeenCalled();
  });

  it('reabrir (anularArrastresDe) lo anula; tras anularlo, un nuevo cierre lo vuelve a crear', async () => {
    const { service, deductions } = armar({ run });
    await service.closeRun(run.id);
    await service.anularArrastresDe(run as any);
    expect(arrastres(deductions).map((d) => d.status)).toEqual(['cancelled']);
    // El anulado sale del índice único: ya no lleva `sourceId`.
    expect(arrastres(deductions)[0]).toMatchObject({ sourceIdAnulado: run.id });
    expect(arrastres(deductions)[0]!.sourceId).toBeUndefined();

    run.status = 'borrador';
    await service.closeRun(run.id);
    expect(arrastres(deductions).map((d) => d.status)).toEqual(['cancelled', 'approved']);
  });

  it('re-cierre después de recalcular: anula el viejo y crea uno con el saldo nuevo', async () => {
    const { service, deductions, runs } = armar({ run });
    runs.cerrar.mockRejectedValueOnce(new Error('falla'));
    await expect(service.closeRun(run.id)).rejects.toThrow();
    run.status = 'borrador';

    // Recalcular anula el arrastre del cierre fallido (y vuelve a armar las colillas).
    await (service as any).anularArrastresDe(run);
    run.slips = [slip('e1', -30_000), slip('e2', 900_000)];
    await service.closeRun(run.id);

    expect(arrastres(deductions).map((d) => [d.status, d.amount])).toEqual([
      ['cancelled', 50_000],
      ['approved', 30_000],
    ]);
  });

  it('si el upsert choca con el índice único (cierre simultáneo), lo toma como «ya existe»', async () => {
    // El repositorio traduce el choque con el índice único a «ya existía» (false).
    const { service, deductions } = armar({ run });
    deductions.crearArrastreSiNoExiste.mockResolvedValueOnce(false);
    await expect(service.closeRun(run.id)).resolves.toBeTruthy();
  });

  it('otro error del upsert no se traga: la corrida no se cierra', async () => {
    const { service, deductions } = armar({ run });
    deductions.crearArrastreSiNoExiste.mockRejectedValueOnce(new Error('E11000 otro'));
    await expect(service.closeRun(run.id)).rejects.toThrow('E11000 otro');
    expect(run.status).toBe('borrador');
  });

  it('si la nómina siguiente ya lo descontó, no lo anula a escondidas', async () => {
    const { service, deductions, runs } = armar({
      run,
      deducciones: [
        {
          source: 'arrastre',
          sourceId: run.id,
          employeeId: 'e1',
          employeeName: 'Ana Ruiz',
          amount: 50_000,
          status: 'applied',
          appliedPeriod: '2026-10',
        },
      ],
    });
    await expect(service.removeRun(run.id)).rejects.toBeInstanceOf(BadRequestException);
    expect(arrastres(deductions)[0]!.status).toBe('applied');
    expect(runs.eliminar).not.toHaveBeenCalled();
  });
});

describe('lineasNominaCausada · arrastre', () => {
  const base: PartesNomina = {
    neto: 0,
    seguridadSocialEmpleado: 0,
    retencionFuente: 0,
    fiado: 0,
    aportesEmpleador: 0,
    provisiones: 0,
  };
  const en = (lines: ReturnType<typeof lineasNominaCausada>, cuenta: string, lado: 'debit' | 'credit') =>
    lines.filter((l) => l.accountCode === cuenta).reduce((s, l) => s + (l[lado] ?? 0), 0);

  it('si sigue debiendo, la 1365 neta crece solo por la diferencia', () => {
    // Descuenta 50.000 del mes anterior y vuelve a quedar debiendo 20.000.
    const lines = lineasNominaCausada({ ...base, neto: 100_000, arrastre: 50_000, saldoACargoEmpleados: 20_000 });
    expect(en(lines, ACC.CXC_TRABAJADORES, 'credit')).toBe(30_000);
    expect(en(lines, ACC.CXC_TRABAJADORES, 'debit')).toBe(0);
    expect(en(lines, ACC.GASTOS_PERSONAL, 'debit')).toBe(130_000);
  });

  it('sin devengado: el arrastre que vuelve a quedar entero no mueve la 1365', () => {
    expect(lineasNominaCausada({ ...base, arrastre: 50_000, saldoACargoEmpleados: 50_000 })).toEqual([]);
  });

  it('un arrastre negativo se rechaza', () => {
    expect(() => lineasNominaCausada({ ...base, neto: 10_000, arrastre: -1 })).toThrow();
  });
});
