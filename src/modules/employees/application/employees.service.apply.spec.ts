import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';

import { EmployeesService, enmascararCuenta } from './employees.service';
import { EmpleadoDuplicadoError } from '../domain/empleado';
import { cargosEnMemoria, empleadosEnMemoria, nuevoIdDePrueba } from '../testing/repositorios-en-memoria.test';

/**
 * Expediente del empleado.
 *
 * Aquí vive el SALARIO, que es el dato del que parte la nómina entera y la
 * liquidación al terminar el contrato. Por eso importa tanto la semántica de la
 * edición parcial: un campo que no viene en el formulario debe quedarse como
 * estaba, y uno que viene vacío debe limpiarse. Si un campo ausente se
 * interpretara como vacío, editar el teléfono borraría el salario.
 *
 * También se guarda el nombre del cargo como copia, para poder listar sin
 * consultar la tabla de cargos. Esa copia tiene que refrescarse al cambiar de
 * cargo, o el listado seguiría mostrando el anterior.
 *
 * El servicio se instancia DIRECTAMENTE con repositorios en memoria. El
 * constructor es: (empleados, cargos).
 */
describe('EmployeesService', () => {
  const CARGO = nuevoIdDePrueba();

  let repo: ReturnType<typeof empleadosEnMemoria>;
  let cargos: ReturnType<typeof cargosEnMemoria>;
  let service: EmployeesService;

  /** Expediente con lo mínimo para las pruebas. */
  function empleado(over: Record<string, unknown> = {}) {
    const id = nuevoIdDePrueba();
    return {
      id,
      _id: id,
      docType: 'CC',
      docNumber: '1020304050',
      firstName: 'Ana',
      lastName: 'Pérez',
      salary: 2_000_000,
      phone: '3001234567',
      status: 'activo',
      // El cargo y su nombre copiado se declaran para poder comprobarlos.
      positionId: undefined as string | undefined,
      positionName: undefined as string | undefined,
      ...over,
    } as any;
  }

  /** Devuelve la fila sembrada (la misma que muta el repositorio en memoria). */
  function build(existente: any = null) {
    repo = empleadosEnMemoria(existente ? [existente] : []);
    cargos = cargosEnMemoria([{ id: CARGO, name: 'Cajero' }]);
    service = new EmployeesService(repo as never, cargos as never);
    return repo.filas[0] as any;
  }

  /** El expediente recién creado. */
  const creado = () => repo.filas[repo.filas.length - 1] as any;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('alta', () => {
    it('guarda la identificación y el salario', async () => {
      build();

      await service.create({
        docType: 'CC',
        docNumber: '1020304050',
        firstName: 'Ana',
        lastName: 'Pérez',
        salary: 2_500_000,
      } as never);

      expect(creado().salary).toBe(2_500_000);
      expect(repo.crear).toHaveBeenCalledOnce();
    });

    it('un documento repetido da un error claro, no un fallo de base', async () => {
      build();
      repo.crear.mockRejectedValue(new EmpleadoDuplicadoError('CC', '1020304050'));

      await expect(
        service.create({
          docNumber: '1020304050',
          firstName: 'Ana',
          lastName: 'Pérez',
        } as never),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('un fallo distinto de duplicado se propaga tal cual', async () => {
      build();
      repo.crear.mockRejectedValue(new Error('sin conexión a la base'));

      await expect(
        service.create({ docNumber: '1', firstName: 'A', lastName: 'B' } as never),
      ).rejects.toThrow('sin conexión a la base');
    });
  });

  describe('edición parcial', () => {
    it('lo que no viene en el formulario no se toca', async () => {
      const emp = empleado();
      build(emp);

      await service.update(emp.id, { phone: '3009999999' } as never);

      expect(emp.phone).toBe('3009999999');
      expect(emp.salary).toBe(2_000_000);
      expect(emp.firstName).toBe('Ana');
    });

    it('un campo enviado vacío sí se limpia', async () => {
      const emp = empleado();
      build(emp);

      await service.update(emp.id, { phone: '' } as never);

      expect(emp.phone).toBeUndefined();
    });

    it('el salario se puede poner en cero explícitamente', async () => {
      const emp = empleado();
      build(emp);

      await service.update(emp.id, { salary: 0 } as never);

      expect(emp.salary).toBe(0);
    });

    it('un empleado inexistente falla claro', async () => {
      build(null);

      await expect(
        service.update(nuevoIdDePrueba(), { phone: '1' } as never),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('un id con formato inválido no se consulta siquiera', async () => {
      build(null);

      await expect(
        service.update('no-es-un-id', { phone: '1' } as never),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repo.actualizar).not.toHaveBeenCalled();
    });
  });

  describe('copia del nombre del cargo', () => {
    it('al asignar un cargo guarda también su nombre', async () => {
      const emp = empleado();
      build(emp);

      await service.update(emp.id, {
        positionId: CARGO,
      } as never);

      expect(emp.positionName).toBe('Cajero');
      expect(emp.positionId).toBe(CARGO);
    });

    it('al quitar el cargo borra también el nombre copiado', async () => {
      const emp = empleado({ positionId: CARGO, positionName: 'Cajero' });
      build(emp);

      await service.update(emp.id, { positionId: '' } as never);

      expect(emp.positionId).toBeUndefined();
      expect(emp.positionName).toBeUndefined();
    });

    it('un cargo que ya no existe deja el nombre vacío, no el anterior', async () => {
      const emp = empleado({ positionName: 'Cajero' });
      build(emp);
      cargos.buscarPorId.mockResolvedValue(null);

      await service.update(emp.id, {
        positionId: CARGO,
      } as never);

      expect(emp.positionName).toBeUndefined();
    });
  });

  describe('campos DIAN de nómina electrónica', () => {
    const dian = {
      secondLastName: 'Gómez',
      otherNames: 'María',
      docTypeDian: '13',
      tipoTrabajador: '01',
      subTipoTrabajador: '00',
      altoRiesgoPension: true,
      tipoContratoDian: '2',
      municipioDaneTrabajo: '05001',
      direccionTrabajo: 'Calle 1 # 2-3',
      medioPago: '47',
    };

    it('un update parcial no borra los demás campos DIAN', async () => {
      const emp = empleado({ ...dian });
      build(emp);

      await service.update(emp.id, { tipoTrabajador: '02' } as never);

      expect(emp).toMatchObject({ ...dian, tipoTrabajador: '02' });
    });

    it('altoRiesgoPension: false se guarda (no se confunde con ausente)', async () => {
      const emp: any = empleado({ altoRiesgoPension: true });
      build(emp);

      await service.update(emp.id, { altoRiesgoPension: false } as never);

      expect(emp.altoRiesgoPension).toBe(false);
    });

    it("'' limpia cada campo DIAN en el update", async () => {
      const emp: any = empleado({ ...dian });
      build(emp);

      await service.update(emp.id, {
        docTypeDian: '',
        tipoTrabajador: '',
        subTipoTrabajador: '',
        tipoContratoDian: '',
        medioPago: '',
        municipioDaneTrabajo: '',
        direccionTrabajo: '',
        secondLastName: '',
        otherNames: '',
      } as never);

      for (const k of Object.keys(dian).filter((k) => k !== 'altoRiesgoPension')) {
        expect(emp[k]).toBeUndefined();
      }
      expect(emp.altoRiesgoPension).toBe(true);
    });

    it("en el alta, '' se trata como ausente", async () => {
      build();

      await service.create({
        docNumber: '1',
        firstName: 'A',
        lastName: 'B',
        docTypeDian: '',
        medioPago: '',
      } as never);

      const emp = creado();
      expect(repo.crear).toHaveBeenCalledOnce();
      expect(emp.docTypeDian).toBeUndefined();
      expect(emp.medioPago).toBeUndefined();
    });
  });

  describe('número de cuenta', () => {
    it('enmascara a los últimos 4 dígitos', () => {
      expect(enmascararCuenta('10012345601')).toBe('••••5601');
      expect(enmascararCuenta('')).toBeUndefined();
      expect(enmascararCuenta(undefined)).toBeUndefined();
      // Una cuenta corta nunca sale entera.
      expect(enmascararCuenta('1234')).toBe('••••34');
      expect(enmascararCuenta('123')).toBe('••••23');
      expect(enmascararCuenta('12')).toBe('••••');
      expect(enmascararCuenta('1')).toBe('••••');
    });

    it('aVista no expone el número completo y marca tieneCuenta', () => {
      const emp = empleado({ accountNumber: '10012345601' });
      build(emp);

      const v = service.aVista(emp as never);

      expect(v.accountNumber).toBe('••••5601');
      expect(v.tieneCuenta).toBe(true);
      expect(JSON.stringify(v)).not.toContain('10012345601');
      expect(v.salary).toBe(2_000_000);
    });

    it('sin cuenta: tieneCuenta false', () => {
      const emp = empleado();
      build(emp);
      expect(service.aVista(emp as never)).toMatchObject({ tieneCuenta: false });
    });

    it('el servicio sigue entregando el número completo para la nómina', async () => {
      const emp = empleado({ accountNumber: '10012345601' });
      build(emp);
      expect(((await service.getOrFail(emp.id)) as any).accountNumber).toBe('10012345601');
    });

    it('un update que reenvía el valor enmascarado NO pisa el número real', async () => {
      const emp: any = empleado({ accountNumber: '10012345601' });
      build(emp);

      await service.update(emp.id, { accountNumber: '••••5601', phone: '1' } as never);

      expect(emp.accountNumber).toBe('10012345601');
      expect(emp.phone).toBe('1');
    });

    it('un valor que empieza por la máscara pero no es la actual da 400 y no escribe', async () => {
      const emp: any = empleado({ accountNumber: '10012345601' });
      build(emp);

      await expect(
        service.update(emp.id, { accountNumber: '••••56019' } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(emp.accountNumber).toBe('10012345601');
      expect(repo.actualizar).not.toHaveBeenCalled();
    });

    it('la máscara se reconoce tras recortar espacios', async () => {
      const emp: any = empleado({ accountNumber: '10012345601' });
      build(emp);
      await service.update(emp.id, { accountNumber: ' ••••5601 ' } as never);
      expect(emp.accountNumber).toBe('10012345601');
    });

    it('un número nuevo lo reemplaza y "" lo limpia', async () => {
      const emp: any = empleado({ accountNumber: '10012345601' });
      build(emp);
      await service.update(emp.id, { accountNumber: '999' } as never);
      expect(emp.accountNumber).toBe('999');
      await service.update(emp.id, { accountNumber: '' } as never);
      expect(emp.accountNumber).toBeUndefined();
    });
  });
});
