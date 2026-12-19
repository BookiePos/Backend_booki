import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';

// SWC emite `Object` como metadata para los @Prop() con uniones de literales y
// @nestjs/mongoose revienta al importar los esquemas. Mismo patrón que el resto
// de las pruebas.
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

import { CustomersService } from './customers.service';
import { ClienteDuplicadoError } from '../domain/customer';
import { clientesEnMemoria } from '../testing/repositorios-en-memoria.test';

/**
 * Búsqueda y alta de clientes.
 *
 * El armado de la búsqueda (regex escapada contra ReDoS) vive en el repositorio
 * de Mongo y se prueba en `cliente.mongo-repository`; aquí se protege lo que el
 * servicio decide: el tope de 200, qué se manda a buscar y cómo se da de alta.
 *
 * El documento duplicado importa: dos fichas del mismo cliente parten su
 * cartera en dos y ninguna muestra lo que debe de verdad.
 *
 * El servicio se instancia DIRECTAMENTE con un repositorio en memoria.
 */
describe('CustomersService', () => {
  let customers: ReturnType<typeof clientesEnMemoria>;
  let service: CustomersService;

  function build(iniciales: Parameters<typeof clientesEnMemoria>[0] = []) {
    customers = clientesEnMemoria(iniciales);
    service = new CustomersService(customers as never);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    build();
  });

  describe('búsqueda', () => {
    it('sin texto solo filtra por activos, con tope de 200', async () => {
      await service.list({});

      expect(customers.listar).toHaveBeenCalledWith(
        { busqueda: undefined, incluirInactivos: false },
        200,
      );
    });

    it('puede incluir los inactivos cuando se pide', async () => {
      await service.list({ includeInactive: true });

      expect(customers.listar.mock.calls[0]![0].incluirInactivos).toBe(true);
    });

    it('manda el texto tal cual al repositorio', async () => {
      await service.list({ search: 'ana' });

      expect(customers.listar.mock.calls[0]![0].busqueda).toBe('ana');
    });
  });

  describe('alta', () => {
    it('guarda el cliente recortando los espacios', async () => {
      await service.create({
        name: '  Ana Pérez  ',
        docNumber: ' 1020304050 ',
        phone: ' 3001234567 ',
      } as never);

      expect(customers.crear.mock.calls[0]![0]).toMatchObject({
        name: 'Ana Pérez',
        docNumber: '1020304050',
        phone: '3001234567',
      });
    });

    it('sin tipo de documento asume cédula', async () => {
      await service.create({ name: 'Ana', docNumber: '1' } as never);

      expect(customers.crear.mock.calls[0]![0].docType).toBe('CC');
    });

    it('nace activo y sin cupo de crédito', async () => {
      await service.create({ name: 'Ana', docNumber: '1' } as never);

      expect(customers.crear.mock.calls[0]![0]).toMatchObject({
        active: true,
        creditLimit: 0,
      });
    });

    it('un documento repetido da un error claro, no un fallo de base', async () => {
      customers.crear.mockRejectedValue(new ClienteDuplicadoError());

      await expect(
        service.create({ name: 'Ana', docNumber: '1020304050' } as never),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('un fallo distinto de duplicado se propaga tal cual', async () => {
      customers.crear.mockRejectedValue(new Error('sin conexión a la base'));

      await expect(
        service.create({ name: 'Ana', docNumber: '1' } as never),
      ).rejects.toThrow('sin conexión a la base');
    });
  });

  describe('edición', () => {
    it('solo toca los campos enviados', async () => {
      build([{ id: 'c1', name: 'Ana', phone: '3001234567', creditLimit: 500_000, active: true }]);

      await service.update('c1', { name: 'Ana María' } as never);

      const cliente = customers.filas[0]!;
      expect(cliente.name).toBe('Ana María');
      expect(cliente.phone).toBe('3001234567');
      expect(cliente.creditLimit).toBe(500_000);
    });

    it('una cadena vacía limpia el campo', async () => {
      build([{ id: 'c1', phone: '3001234567' }]);

      await service.update('c1', { phone: '' } as never);

      expect(customers.filas[0]!.phone).toBeUndefined();
    });

    it('un cliente inexistente falla claro', async () => {
      await expect(
        service.update('c1', { name: 'Ana' } as never),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
