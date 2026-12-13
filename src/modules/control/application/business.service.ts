import { Inject, Injectable } from '@nestjs/common';
import {
  BusinessPlan,
  BusinessStatus,
  BusinessType,
  TRIAL_DAYS,
} from '../domain/control.constants';
import {
  PLAN_QUOTAS,
  normalizePlan,
  type BusinessAddOns,
} from '../domain/plans';
import { PlanUpgradeRequiredException } from '../domain/plan-upgrade.exception';
import type { BusinessRecord } from '../domain/business';
import {
  BUSINESS_REPOSITORY,
  type BusinessRepository,
} from '../domain/repositories/business.repository';

export interface CreateBusinessInput {
  name: string;
  nit?: string;
  plan: BusinessPlan;
  tipoNegocio: BusinessType;
  ownerEmail: string;
}

/**
 * Alta y consulta de empresas en la base de control. Cada empresa nueva fija su
 * `dbName = biz_<_id>` en el momento de crearse; esa base la provisiona luego el
 * RegistrationService (roles, sede, dueño).
 */
@Injectable()
export class BusinessService {
  constructor(
    @Inject(BUSINESS_REPOSITORY)
    private readonly businesses: BusinessRepository,
  ) {}

  /** El repositorio asigna el `id` y deriva de él `dbName` (`biz_<id>`). */
  async create(input: CreateBusinessInput): Promise<BusinessRecord> {
    const trialEndsAt = new Date(Date.now() + TRIAL_DAYS * 86400 * 1000);
    return this.businesses.create({
      name: input.name.trim(),
      nit: input.nit?.trim(),
      plan: input.plan,
      tipoNegocio: input.tipoNegocio,
      status: 'trial',
      trialEndsAt,
      ownerEmail: input.ownerEmail.toLowerCase(),
    });
  }

  /** Deshace un alta que no llegó a terminar (compensación del registro). */
  async remove(id: string): Promise<void> {
    await this.businesses.deleteById(id);
  }

  findById(id: string): Promise<BusinessRecord | null> {
    return this.businesses.findById(id);
  }

  /** Mes actual en formato YYYY-MM (zona Colombia, UTC-5). */
  private currentDocsPeriod(): string {
    return new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 7);
  }

  /**
   * Suma créditos de documentos comprados en paquetes (no expiran).
   *
   * Idempotente por pago: la suma y el registro de `paymentId` van en el mismo
   * update atómico, y el filtro excluye los pagos ya acreditados. Un reintento
   * de la facturación (webhook repetido, barrido que retoma un pago a medias)
   * no vuelve a sumar.
   */
  async addDocCredits(id: string, docs: number, paymentId: string): Promise<void> {
    if (docs <= 0) return;
    await this.businesses.addDocCredits(id, docs, paymentId);
  }

  /**
   * Consume un documento electrónico contra el cupo MENSUAL del plan; si el mes
   * ya se agotó, tira de los créditos comprados (que no expiran). Atómico y
   * seguro ante concurrencia; lanza 402 si no queda cupo. El contador mensual se
   * reinicia solo al cambiar de mes.
   */
  async consumeDocument(
    id: string,
    plan?: string | null,
  ): Promise<'monthly' | 'credit'> {
    const period = this.currentDocsPeriod();
    const base = PLAN_QUOTAS[normalizePlan(plan)].documentsPerMonth;

    // Reinicia el contador si cambió el mes (atómico e idempotente).
    await this.businesses.resetDocsPeriodIfChanged(id, period);

    // 1) Consumir del cupo mensual del plan.
    if (await this.businesses.takeMonthlyDocument(id, base)) return 'monthly';

    // 2) Mes agotado → consumir un crédito comprado.
    if (await this.businesses.takeDocCredit(id)) return 'credit';

    throw new PlanUpgradeRequiredException(
      `Alcanzaste el tope de ${base} documentos electrónicos de tu plan este mes. Compra un paquete de documentos o mejora tu plan.`,
      { reason: 'quota', quota: 'documents' },
    );
  }

  /**
   * Devuelve un documento al cupo cuando la emisión falló DESPUÉS de cobrarlo
   * (p. ej. el índice único del consecutivo rechazó la inserción). Deshace
   * exactamente lo que hizo `consumeDocument`: `origen` dice de dónde salió
   * (cupo mensual o crédito comprado). Atómico y sin pasar de cero.
   */
  async refundDocument(id: string, origen: 'monthly' | 'credit'): Promise<void> {
    const period = this.currentDocsPeriod();
    if (origen === 'credit') {
      await this.businesses.refundDocCredit(id, period);
      return;
    }
    // Solo si seguimos en el mismo mes: si el contador ya se reinició, no hay nada que devolver.
    await this.businesses.refundMonthlyDocument(id, period);
  }

  /**
   * Consume una lectura de factura por foto contra el cupo MENSUAL del plan.
   *
   * Mismo mecanismo que `consumeDocument` —reset atómico al cambiar de mes y
   * `findOneAndUpdate` condicional para que dos peticiones simultáneas no se
   * pisen—, pero con contador propio: escanear no debe gastar los documentos
   * electrónicos del negocio. Aquí no hay créditos comprados: si se agota el
   * mes, se mejora el plan.
   */
  async consumeScan(id: string, plan?: string | null): Promise<void> {
    const period = this.currentDocsPeriod();
    const base = PLAN_QUOTAS[normalizePlan(plan)].invoiceScansPerMonth;

    await this.businesses.resetScansPeriodIfChanged(id, period);

    if (await this.businesses.takeScan(id, base)) return;

    throw new PlanUpgradeRequiredException(
      `Alcanzaste el tope de ${base} facturas por foto de tu plan este mes. Mejora tu plan para leer más.`,
      { reason: 'quota', quota: 'invoiceScans' },
    );
  }

  /** Uso de lecturas del mes en curso (para mostrarlo en el módulo). */
  async scanUsage(
    id: string,
  ): Promise<{ used: number; base: number; period: string }> {
    const period = this.currentDocsPeriod();
    const business = await this.findById(id);
    const base = PLAN_QUOTAS[normalizePlan(business?.plan)].invoiceScansPerMonth;
    const used =
      business?.scansPeriod === period ? (business?.scansThisMonth ?? 0) : 0;
    return { used, base, period };
  }

  /** Uso de documentos del mes en curso (para el panel de facturación). */
  async documentUsage(
    id: string,
  ): Promise<{ used: number; base: number; credits: number; period: string }> {
    const period = this.currentDocsPeriod();
    const business = await this.findById(id);
    const base = PLAN_QUOTAS[normalizePlan(business?.plan)].documentsPerMonth;
    const used =
      business?.docsPeriod === period ? (business?.docsThisMonth ?? 0) : 0;
    return { used, base, credits: business?.docCredits ?? 0, period };
  }

  /**
   * Actualiza el plan, complementos y/o estado de una empresa. Lo usa el módulo
   * de facturación al aprobarse un pago (activar plan/complementos) o al agotar
   * los reintentos de cobro (suspender). Solo toca los campos provistos.
   */
  async updatePlan(
    id: string,
    patch: {
      plan?: BusinessPlan;
      addOns?: BusinessAddOns;
      status?: BusinessStatus;
    },
  ): Promise<BusinessRecord | null> {
    return this.businesses.updatePlan(id, patch);
  }

  /**
   * Empresas operativas (trial o activas) con su base de datos. Lo usan los
   * procesos programados para iterar tenant por tenant abriendo su contexto.
   */
  listActive(): Promise<BusinessRecord[]> {
    return this.businesses.listActive();
  }

  /** ¿Ya existe una empresa con este NIT? (unicidad a nivel plataforma). */
  async nitExists(nit: string): Promise<boolean> {
    const clean = nit.trim();
    if (!clean) return false;
    return this.businesses.existsByNit(clean);
  }
}
