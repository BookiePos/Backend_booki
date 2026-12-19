import { describe, it, expect } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';

import { EmployeesService } from './employees.service';
import { cargosEnMemoria, empleadosEnMemoria, nuevoIdDePrueba } from '../testing/repositorios-en-memoria.test';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';

/**
 * Ítem 3.9: alcance por sede en empleados. El expediente trae salario,
 * documento y datos de contacto. Antes cualquiera con `employees.view` veía el
 * de toda la empresa, y un Administrador de la sede A editaba a la gente de la
 * B. Quien no ve todas las sedes solo ve y edita a los de las suyas; los que
 * no tienen sede son de la empresa y solo los ve quien ve todas.
 */
describe('EmployeesService · alcance por sede', () => {
  const sedeA = nuevoIdDePrueba();
  const sedeB = nuevoIdDePrueba();
  const adminA = {
    userId: 'u1',
    role: 'admin',
    permissions: ['employees.view', 'employees.manage'],
    sedeIds: [sedeA],
  } as unknown as JwtUser;
  const duena = { ...adminA, role: 'owner', sedeIds: [] } as unknown as JwtUser;

  function makeService(empleado?: Record<string, unknown>) {
    const repo = empleadosEnMemoria(empleado ? [empleado as never] : []);
    const service = new EmployeesService(repo as never, cargosEnMemoria() as never);
    return { service, repo };
  }

  it('el listado se limita a las sedes del usuario', async () => {
    const { service, repo } = makeService();
    await service.list(adminA);
    expect(repo.listar).toHaveBeenCalledWith([sedeA]);
  });

  it('el Dueño lista a todos, con o sin sede', async () => {
    const { service, repo } = makeService();
    await service.list(duena);
    expect(repo.listar).toHaveBeenCalledWith(null);
  });

  it('el expediente de alguien de otra sede o sin sede da 404', async () => {
    for (const sedeId of [sedeB, undefined]) {
      const { service } = makeService({ sedeId });
      await expect(
        service.getOrFail(nuevoIdDePrueba(), adminA),
      ).rejects.toBeInstanceOf(NotFoundException);
    }
  });

  it('no puede crear ni mover a nadie a una sede ajena, ni dejarlo sin sede', async () => {
    const { service } = makeService();
    for (const sedeId of [sedeB, '', undefined]) {
      await expect(
        service.create({ docNumber: '1', firstName: 'A', lastName: 'B', sedeId } as never, adminA),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    const idPropio = nuevoIdDePrueba();
    const propio = makeService({ id: idPropio, sedeId: sedeA });
    await expect(
      propio.service.update(
        idPropio,
        { sedeId: sedeB } as never,
        adminA,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
