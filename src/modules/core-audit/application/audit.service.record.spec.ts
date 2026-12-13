import { describe, it, expect, vi, beforeEach } from 'vitest';

import { AuditService } from './audit.service';

/**
 * Registro de auditoría: quién hizo qué y cuándo.
 *
 * Tiene una regla que va en contra del instinto: NUNCA puede lanzar. Si la
 * escritura del log falla, la venta o el gasto que se estaba haciendo tienen
 * que completarse igual. Auditar es importante, pero no más que operar.
 *
 * La otra pieza es el módulo, que se deduce del primer tramo de la ruta y es lo
 * que después permite filtrar el historial. Si se dedujera mal, los registros
 * existirían pero nadie los encontraría.
 *
 * El servicio se instancia DIRECTAMENTE con el repositorio simulado.
 */
describe('AuditService', () => {
  let logs: any;
  let service: AuditService;

  function build() {
    logs = {
      registrar: vi.fn().mockResolvedValue(undefined),
      listar: vi.fn().mockResolvedValue([]),
      modulos: vi.fn().mockResolvedValue(['sales']),
    };
    service = new AuditService(logs as never);
  }

  const evento = {
    userEmail: 'duena@negocio.com',
    method: 'POST',
    path: '/finance/expenses',
    statusCode: 201,
    success: true,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    build();
  });

  describe('registro', () => {
    it('guarda el evento con el módulo deducido de la ruta', async () => {
      await service.record(evento);

      expect(logs.registrar.mock.calls[0][0]).toMatchObject({
        module: 'finance',
        path: '/finance/expenses',
        userEmail: 'duena@negocio.com',
      });
    });

    it('una ruta de un solo tramo también tiene módulo', async () => {
      await service.record({ ...evento, path: '/sales' });

      expect(logs.registrar.mock.calls[0][0].module).toBe('sales');
    });

    it('la raíz no deja el módulo vacío', async () => {
      await service.record({ ...evento, path: '/' });

      expect(logs.registrar.mock.calls[0][0].module).toBe('/');
    });

    it('los parámetros de consulta no se cuelan en el módulo', async () => {
      await service.record({ ...evento, path: '/reports?from=2026-01-01' });

      expect(logs.registrar.mock.calls[0][0].module).toBe('reports');
    });

    it('un fallo al auditar NO tumba la operación de negocio', async () => {
      logs.registrar.mockRejectedValue(new Error('colección de solo lectura'));

      await expect(service.record(evento)).resolves.toBeUndefined();
    });

    it('registra también las operaciones fallidas, con su error', async () => {
      await service.record({
        ...evento,
        success: false,
        statusCode: 403,
        error: 'No tiene permisos para esta acción',
      });

      expect(logs.registrar.mock.calls[0][0]).toMatchObject({
        success: false,
        statusCode: 403,
        error: 'No tiene permisos para esta acción',
      });
    });
  });

  describe('consulta', () => {
    it('filtra por usuario y módulo', async () => {
      await service.list({ userEmail: 'a@b.c', module: 'finance' });

      expect(logs.listar.mock.calls[0][0]).toMatchObject({
        userEmail: 'a@b.c',
        module: 'finance',
      });
    });

    it('el método se normaliza a mayúsculas', async () => {
      await service.list({ method: 'post' });

      expect(logs.listar.mock.calls[0][0].method).toBe('POST');
    });

    it('el rango de fechas cubre el día completo del extremo final', async () => {
      // Si el "hasta" se tomara a medianoche, se perdería todo lo del último
      // día, que es justo lo que se suele estar buscando.
      await service.list({ from: '2026-09-01', to: '2026-09-10' });

      const { desde, hasta } = logs.listar.mock.calls[0][0];
      expect(desde.getHours()).toBe(0);
      expect(hasta.getHours()).toBe(23);
      expect(hasta.getMinutes()).toBe(59);
    });

    it('sin fechas no filtra por rango', async () => {
      await service.list({});

      const { desde, hasta } = logs.listar.mock.calls[0][0];
      expect(desde).toBeUndefined();
      expect(hasta).toBeUndefined();
    });

    it('acota el tamaño de la respuesta', async () => {
      await service.list({ limit: 100_000 });

      expect(logs.listar.mock.calls[0][0].limit).toBe(1_000);
    });

    it('un límite absurdo por abajo tampoco pasa', async () => {
      await service.list({ limit: 0 });

      expect(logs.listar.mock.calls[0][0].limit).toBe(1);
    });

    it('sin límite pide 200', async () => {
      await service.list({});

      expect(logs.listar.mock.calls[0][0].limit).toBe(200);
    });

    it('los módulos salen del repositorio', async () => {
      expect(await service.modules()).toEqual(['sales']);
    });
  });
});
