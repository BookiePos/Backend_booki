import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BusinessService } from './business.service';
import { PLAN_QUOTAS } from '../domain/plans';
import { PlanUpgradeRequiredException } from '../domain/plan-upgrade.exception';
import type { BusinessRepository } from '../domain/repositories/business.repository';

/**
 * Cupo de documentos electrónicos: cuántas facturas puede emitir una empresa.
 *
 * Es cupo que el cliente PAGA, de dos formas distintas que no se pueden
 * confundir: el cupo mensual del plan, que se reinicia cada mes, y los paquetes
 * comprados, que no expiran. El orden importa —primero el mensual, después los
 * comprados—; al revés, un cliente gastaría paquetes que compró teniendo cupo
 * gratis disponible.
 *
 * La atomicidad (el descuento condicionado que impide que dos facturas pasen
 * por el último cupo) vive en el repositorio y se prueba en
 * `infrastructure/mongo/business.mongo-repository.spec.ts`. Aquí se prueba la
 * REGLA: el orden, el tope por plan y el 402.
 *
 * El servicio se instancia DIRECTAMENTE con el repositorio simulado.
 */
describe('BusinessService · cupo de documentos electrónicos', () => {
  const BIZ = '68b0f3c2a1d4e5f6a7b8c9d0';
  const CUPO_PUNTO = PLAN_QUOTAS.punto.documentsPerMonth;

  let repo: { [K in keyof BusinessRepository]: ReturnType<typeof vi.fn> };
  let service: BusinessService;

  function build(opts: {
    mensual?: boolean;
    credito?: boolean;
    scan?: boolean;
    empresa?: unknown;
  } = {}) {
    repo = {
      create: vi.fn(),
      deleteById: vi.fn(async () => undefined),
      findById: vi.fn(async () => opts.empresa ?? null),
      listActive: vi.fn(),
      existsByNit: vi.fn(),
      updatePlan: vi.fn(),
      addDocCredits: vi.fn(async () => undefined),
      resetDocsPeriodIfChanged: vi.fn(async () => undefined),
      takeMonthlyDocument: vi.fn(async () => opts.mensual ?? false),
      takeDocCredit: vi.fn(async () => opts.credito ?? false),
      refundDocCredit: vi.fn(async () => undefined),
      refundMonthlyDocument: vi.fn(async () => undefined),
      resetScansPeriodIfChanged: vi.fn(async () => undefined),
      takeScan: vi.fn(async () => opts.scan ?? false),
    };
    service = new BusinessService(repo as unknown as BusinessRepository);
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('consume primero el cupo mensual del plan, sin tocar los créditos', async () => {
    build({ mensual: true, credito: true });

    await expect(service.consumeDocument(BIZ, 'punto')).resolves.toBe('monthly');

    expect(repo.takeMonthlyDocument).toHaveBeenCalledWith(BIZ, CUPO_PUNTO);
    expect(repo.takeDocCredit).not.toHaveBeenCalled();
  });

  it('agotado el mes, tira de un crédito comprado', async () => {
    build({ mensual: false, credito: true });

    await expect(service.consumeDocument(BIZ, 'punto')).resolves.toBe('credit');

    expect(repo.takeMonthlyDocument).toHaveBeenCalledOnce();
    expect(repo.takeDocCredit).toHaveBeenCalledWith(BIZ);
  });

  it('sin cupo mensual ni créditos, pide mejorar el plan', async () => {
    build();

    await expect(service.consumeDocument(BIZ, 'punto')).rejects.toBeInstanceOf(
      PlanUpgradeRequiredException,
    );
  });

  it('el mensaje de tope nombra el cupo real del plan', async () => {
    build();

    await expect(service.consumeDocument(BIZ, 'cadena')).rejects.toThrow(
      String(PLAN_QUOTAS.cadena.documentsPerMonth),
    );
  });

  it('cada plan tiene su propio tope', async () => {
    build({ mensual: true });
    await service.consumeDocument(BIZ, 'cadena');

    expect(repo.takeMonthlyDocument).toHaveBeenCalledWith(
      BIZ,
      PLAN_QUOTAS.cadena.documentsPerMonth,
    );
  });

  it('una empresa sin plan cae en el plan base, no en cupo infinito', async () => {
    build({ mensual: true });

    await service.consumeDocument(BIZ, null);

    const tope = repo.takeMonthlyDocument.mock.calls[0]![1];
    expect(typeof tope).toBe('number');
    expect(tope).toBeGreaterThan(0);
  });

  describe('reinicio mensual', () => {
    it('reinicia el contador ANTES de reclamar cupo', async () => {
      build({ mensual: true });

      await service.consumeDocument(BIZ, 'punto');

      expect(repo.resetDocsPeriodIfChanged.mock.invocationCallOrder[0]).toBeLessThan(
        repo.takeMonthlyDocument.mock.invocationCallOrder[0]!,
      );
    });

    it('el período se calcula en hora de Colombia', async () => {
      build({ mensual: true });

      await service.consumeDocument(BIZ, 'punto');

      const periodo = repo.resetDocsPeriodIfChanged.mock.calls[0]![1];
      const esperado = new Date(Date.now() - 5 * 3600 * 1000)
        .toISOString()
        .slice(0, 7);
      expect(periodo).toBe(esperado);
    });
  });

  describe('devolución del cupo', () => {
    it('un crédito comprado vuelve al saldo de créditos', async () => {
      build();

      await service.refundDocument(BIZ, 'credit');

      expect(repo.refundDocCredit).toHaveBeenCalledWith(BIZ, expect.stringMatching(/^\d{4}-\d{2}$/));
      expect(repo.refundMonthlyDocument).not.toHaveBeenCalled();
    });

    it('un documento del mes vuelve al cupo mensual', async () => {
      build();

      await service.refundDocument(BIZ, 'monthly');

      expect(repo.refundMonthlyDocument).toHaveBeenCalledWith(BIZ, expect.stringMatching(/^\d{4}-\d{2}$/));
      expect(repo.refundDocCredit).not.toHaveBeenCalled();
    });
  });

  describe('créditos comprados', () => {
    it('suma los documentos del paquete al saldo, identificados por pago', async () => {
      build();

      await service.addDocCredits(BIZ, 500, 'pay1');

      expect(repo.addDocCredits).toHaveBeenCalledWith(BIZ, 500, 'pay1');
    });

    it('acreditar cero o menos no toca el saldo', async () => {
      build();

      await service.addDocCredits(BIZ, 0, 'pay1');
      await service.addDocCredits(BIZ, -10, 'pay2');

      expect(repo.addDocCredits).not.toHaveBeenCalled();
    });
  });

  describe('lecturas de factura por foto', () => {
    it('llevan contador propio: escanear no gasta documentos electrónicos', async () => {
      build({ scan: true });

      await service.consumeScan(BIZ, 'punto');

      expect(repo.takeScan).toHaveBeenCalledWith(
        BIZ,
        PLAN_QUOTAS.punto.invoiceScansPerMonth,
      );
      expect(repo.resetScansPeriodIfChanged).toHaveBeenCalledOnce();
      expect(repo.takeMonthlyDocument).not.toHaveBeenCalled();
      expect(repo.takeDocCredit).not.toHaveBeenCalled();
    });

    it('agotado el mes no hay créditos que valgan: se mejora el plan', async () => {
      build({ scan: false });

      await expect(service.consumeScan(BIZ, 'punto')).rejects.toBeInstanceOf(
        PlanUpgradeRequiredException,
      );
      // Un solo intento: no existe el respaldo de créditos comprados.
      expect(repo.takeScan).toHaveBeenCalledOnce();
      expect(repo.takeDocCredit).not.toHaveBeenCalled();
    });
  });

  describe('alta y consulta', () => {
    it('al crear, normaliza el texto y abre la prueba gratis', async () => {
      build();
      repo.create.mockResolvedValue({ id: BIZ });

      await service.create({
        name: '  Mi Tienda ',
        nit: ' 900123 ',
        plan: 'punto',
        tipoNegocio: 'retail',
        ownerEmail: 'DUENO@Correo.COM',
      });

      const arg = repo.create.mock.calls[0]![0];
      expect(arg).toMatchObject({
        name: 'Mi Tienda',
        nit: '900123',
        status: 'trial',
        ownerEmail: 'dueno@correo.com',
      });
      expect(arg.trialEndsAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('un NIT en blanco no cuenta como existente y no consulta', async () => {
      build();

      await expect(service.nitExists('   ')).resolves.toBe(false);
      expect(repo.existsByNit).not.toHaveBeenCalled();
    });
  });

  describe('uso informado en el panel', () => {
    it('un período viejo se muestra como consumo cero, no como el del mes pasado', async () => {
      build({
        empresa: {
          plan: 'punto',
          docsPeriod: '2020-01',
          docsThisMonth: 380,
          docCredits: 100,
        },
      });

      const uso = await service.documentUsage(BIZ);

      expect(uso.used).toBe(0);
      expect(uso.base).toBe(CUPO_PUNTO);
      expect(uso.credits).toBe(100);
    });

    it('el consumo del mes en curso sí se reporta', async () => {
      const periodo = new Date(Date.now() - 5 * 3600 * 1000)
        .toISOString()
        .slice(0, 7);
      build({
        empresa: {
          plan: 'punto',
          docsPeriod: periodo,
          docsThisMonth: 380,
          docCredits: 0,
        },
      });

      const uso = await service.documentUsage(BIZ);

      expect(uso.used).toBe(380);
      expect(uso.period).toBe(periodo);
    });
  });
});
