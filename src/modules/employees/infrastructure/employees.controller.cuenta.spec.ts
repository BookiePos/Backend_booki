import { describe, it, expect } from 'vitest';

import { EmployeesController } from './employees.controller';
import { EmployeesService } from '../application/employees.service';
import { cargosEnMemoria, empleadosEnMemoria } from '../testing/repositorios-en-memoria.test';

const CUENTA = '10012345601';

/** Las 4 rutas que devuelven un empleado deben pasar por `aVista`. */
describe('EmployeesController · número de cuenta', () => {
  function build() {
    const repo = empleadosEnMemoria([
      { docNumber: '1', firstName: 'Ana', lastName: 'Pérez', accountNumber: CUENTA },
    ]);
    const emp = repo.filas[0]!;
    const service = new EmployeesService(repo as never, cargosEnMemoria() as never);
    return { ctl: new EmployeesController(service), emp };
  }

  const sinNumero = (r: unknown) => {
    const t = JSON.stringify(r);
    expect(t).not.toContain(CUENTA);
    expect(t).toContain('••••5601');
  };

  it('listado', async () => {
    const { ctl } = build();
    sinNumero(await ctl.list(undefined as never));
  });

  it('detalle', async () => {
    const { ctl, emp } = build();
    sinNumero(await ctl.get(emp.id, undefined as never));
  });

  it('POST', async () => {
    const { ctl } = build();
    sinNumero(await ctl.create({ docNumber: '1', firstName: 'A', lastName: 'B', accountNumber: CUENTA } as never, undefined as never));
  });

  it('PATCH', async () => {
    const { ctl, emp } = build();
    sinNumero(await ctl.update(emp.id, { phone: '1' } as never, undefined as never));
  });
});
