import { describe, it, expect, vi } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';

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
  nuevoIdDePrueba,
  parametrosEnMemoria,
} from '../testing/repositorios-en-memoria.test';
import { empleadosEnMemoria } from '../../employees/testing/repositorios-en-memoria.test';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';

/**
 * Ítem 3.9: alcance por sede en nómina. Una colilla trae el salario y los
 * descuentos de cada persona. Quien no ve todas las sedes solo trabaja con las
 * corridas de SUS sedes (nunca con la consolidada de la empresa), con sus
 * empleados y con los consumos de ellos.
 */
describe('PayrollService · alcance por sede', () => {
  const sedeA = nuevoIdDePrueba();
  const sedeB = nuevoIdDePrueba();
  const adminA = {
    userId: 'u1',
    email: 'admin@a.co',
    role: 'admin',
    permissions: ['payroll.view', 'payroll.manage'],
    sedeIds: [sedeA],
  } as unknown as JwtUser;

  function makeService(opts: {
    run?: Record<string, unknown>;
    empleado?: Record<string, unknown>;
    deduccion?: Record<string, unknown>;
  } = {}) {
    const runs = corridasEnMemoria(opts.run ? [opts.run as never] : []);
    const employees = empleadosEnMemoria(opts.empleado ? [opts.empleado as never] : []);
    const deductions = deduccionesEnMemoria(opts.deduccion ? [opts.deduccion as never] : []);
    const service = new PayrollService(
      parametrosEnMemoria() as never,
      runs as never,
      employees as never,
      {} as never,
      {} as never,
      deductions as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { service, runs, deductions, employees };
  }

  it('lista solo las corridas de sus sedes', async () => {
    const { service, runs } = makeService();
    await service.listRuns(adminA);
    expect(runs.listarResumen).toHaveBeenCalledWith([sedeA]);
  });

  it('una corrida de otra sede o de toda la empresa da 404', async () => {
    for (const run of [
      { coverage: 'sede', sedeId: sedeB, status: 'borrador', slips: [] },
      { coverage: 'all', status: 'borrador', slips: [] },
    ]) {
      const { service } = makeService({ run });
      const id = (run as { id?: string }).id ?? '';
      await expect(service.getRun(id, adminA)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.closeRun(id, adminA)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.removeRun(id, adminA)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.recalcRun(id, adminA)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.sendSlip(id, 'e1', adminA)).rejects.toBeInstanceOf(NotFoundException);
    }
  });

  it('no liquida la nómina de toda la empresa ni la de otra sede', async () => {
    const { service, runs } = makeService();
    await expect(
      service.createRun({ period: '2026-10', coverage: 'all' } as never, adminA),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.createRun(
        { period: '2026-10', coverage: 'sede', sedeId: sedeB.toString() } as never,
        adminA,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(runs.buscarPorPeriodoCobertura).not.toHaveBeenCalled();
  });

  it('no simula, liquida ni descuenta a un empleado de otra sede', async () => {
    const empleado = { id: nuevoIdDePrueba(), sedeId: sedeB, salary: 2_000_000, firstName: 'A', lastName: 'B' };
    const { service, deductions } = makeService({ empleado });
    const employeeId = empleado.id;
    await expect(service.preview({ employeeId } as never, adminA)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.liquidacion(
        { employeeId, fechaInicio: '2026-01-01', fechaFin: '2026-10-01', motivo: 'renuncia' } as never,
        adminA,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.novedadesTurnos(employeeId, '2026-10-01', '2026-10-15', adminA),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.createDeduction({ employeeId, concept: 'x', amount: 1000 } as never, adminA),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(deductions.crear).not.toHaveBeenCalled();
  });

  it('el consumo POS (sinAlcanceDeSede) acepta un empleado de otra sede o sin sede', async () => {
    for (const sedeId of [sedeB, undefined]) {
      const employeeId = nuevoIdDePrueba();
      const { service, deductions } = makeService({
        empleado: { id: employeeId, firstName: 'A', lastName: 'B', docNumber: '1', sedeId },
      });
      await service.createDeduction(
        { employeeId, concept: 'x', amount: 1000, source: 'sale' } as never,
        adminA,
        { sinAlcanceDeSede: true },
      );
      expect(deductions.crear).toHaveBeenCalledTimes(1);
    }
  });

  it('assertEmpleadoParaConsumo: rechaza al inexistente y al inactivo', async () => {
    const inexistente = makeService().service;
    await expect(inexistente.assertEmpleadoParaConsumo(nuevoIdDePrueba())).rejects.toThrow();
    const retirado = nuevoIdDePrueba();
    const inactivo = makeService({ empleado: { id: retirado, status: 'retirado' } }).service;
    await expect(inactivo.assertEmpleadoParaConsumo(retirado)).rejects.toThrow();
    const vigente = nuevoIdDePrueba();
    const activo = makeService({ empleado: { id: vigente, status: 'activo' } }).service;
    await expect(activo.assertEmpleadoParaConsumo(vigente)).resolves.toBeUndefined();
  });

  it('los consumos: lista los de sus sedes y no aprueba los de otra', async () => {
    const id = nuevoIdDePrueba();
    const { service, deductions } = makeService({
      deduccion: { id, status: 'pending', sedeId: sedeB },
    });
    await service.listDeductions({}, adminA);
    expect(deductions.listar).toHaveBeenCalledWith(expect.objectContaining({ sedeIds: [sedeA] }));

    await expect(service.approveDeduction(id, adminA)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.rejectDeduction(id, adminA)).rejects.toBeInstanceOf(NotFoundException);
  });
});
