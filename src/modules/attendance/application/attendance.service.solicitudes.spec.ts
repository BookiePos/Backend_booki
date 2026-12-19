import { describe, it, expect, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { AttendanceService } from './attendance.service';
import { asistenciaEnMemoria, nuevoIdDePrueba } from '../testing/repositorios-en-memoria.test';
import { empleadosEnMemoria } from '../../employees/testing/repositorios-en-memoria.test';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import type { SolicitudEdicionData } from '../domain/asistencia';

describe('AttendanceService · resumen y solicitudes de edición', () => {
  const SEDE = nuevoIdDePrueba();
  const EMP = nuevoIdDePrueba();
  const user = {
    userId: 'u1',
    email: 'admin@bookipos.local',
    role: 'admin',
    sedeIds: [SEDE],
    permissions: [],
  } as unknown as JwtUser;

  function solicitud(over: Partial<SolicitudEdicionData> = {}): SolicitudEdicionData {
    const id = nuevoIdDePrueba();
    return {
      id,
      _id: id,
      sedeId: SEDE,
      employeeId: EMP,
      employeeName: 'Ana Pérez',
      workDate: '2026-09-10',
      proposedCheckOut: '18:00',
      reason: 'olvidé marcar',
      status: 'pending',
      ...over,
    };
  }

  function build(sol: SolicitudEdicionData | null, marca: Record<string, unknown> | null) {
    const asistencia = asistenciaEnMemoria(marca ? [{ sedeId: SEDE, employeeId: EMP, workDate: '2026-09-10', ...marca }] : []);
    const solicitudes = {
      buscarPorId: vi.fn(async () => sol),
      resolver: vi.fn(async (_id: string, r: object) => (sol ? { ...sol, ...r } : null)),
      listar: vi.fn(async () => []),
      buscarPendiente: vi.fn(async () => null),
      crear: vi.fn(async (n: object) => ({ ...n, id: 'x', _id: 'x' })),
    };
    const sedes = { list: vi.fn(async (ids: string[]) => ids.map((id) => ({ id, name: 'Centro' }))) };
    const service = new AttendanceService(asistencia as never, solicitudes as never, empleadosEnMemoria() as never, sedes as never);
    return { service, asistencia, solicitudes, sedes };
  }

  it('aprobar aplica solo la hora propuesta y conserva la otra, sin la regla write-once', async () => {
    const sol = solicitud();
    const { service, asistencia, solicitudes } = build(sol, { checkIn: '08:00', checkOut: '16:00', hours: 8 });

    const r = await service.resolveRequest(sol.id, { approve: true, note: ' ok ' } as never, user);

    expect(asistencia.fijar.mock.calls[0]![1]).toEqual({
      checkIn: '08:00',
      checkOut: '18:00',
      hours: 10,
      employeeName: 'Ana Pérez',
      registeredByEmail: 'admin@bookipos.local',
    });
    expect(solicitudes.resolver).toHaveBeenCalledWith(sol.id, {
      status: 'approved',
      resolvedByEmail: 'admin@bookipos.local',
      resolutionNote: 'ok',
    });
    expect(r.status).toBe('approved');
  });

  it('rechazar no toca la marca; una solicitud ya resuelta falla', async () => {
    const sol = solicitud();
    const { service, asistencia } = build(sol, { checkIn: '08:00', checkOut: '16:00' });
    await service.resolveRequest(sol.id, { approve: false } as never, user);
    expect(asistencia.fijar).not.toHaveBeenCalled();

    const resuelta = solicitud({ status: 'approved' });
    await expect(
      build(resuelta, null).service.resolveRequest(resuelta.id, { approve: true } as never, user),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('el listado sin sede se limita al alcance del usuario; con sede, a esa', async () => {
    const { service, solicitudes } = build(null, null);
    await service.listRequests({ status: 'pending' }, user);
    expect(solicitudes.listar).toHaveBeenLastCalledWith({ sedeId: undefined, sedeIds: [SEDE], status: 'pending' });
    await service.listRequests({ sedeId: SEDE }, user);
    expect(solicitudes.listar).toHaveBeenLastCalledWith({ sedeId: SEDE, sedeIds: undefined, status: undefined });
  });

  it('el resumen redondea y rotula cada sede con su nombre', async () => {
    const { service, asistencia, sedes } = build(null, null);
    asistencia.resumir.mockResolvedValue([
      { employeeId: EMP, sedeId: SEDE, employeeName: 'Ana', hours: 16.004, days: 2 },
    ] as never);
    const r = await service.summary('2026-09-01', '2026-09-30', undefined, user);
    expect(asistencia.resumir).toHaveBeenCalledWith({ desde: '2026-09-01', hasta: '2026-09-30', sedeId: undefined, sedeIds: [SEDE] });
    expect(sedes.list).toHaveBeenCalledWith([SEDE]);
    expect(r).toEqual([{ userId: EMP, userName: 'Ana', sedeId: SEDE, sedeName: 'Centro', hours: 16, days: 2 }]);
  });
});
