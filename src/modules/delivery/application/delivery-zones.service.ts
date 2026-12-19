import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  CreateDeliveryZoneDto,
  UpdateDeliveryZoneDto,
} from './dto/delivery-zone.dto';
import { ZoneRef } from '../domain/delivery.constants';
import {
  assertSedeAccess,
  type SedeScopeUser,
} from '../../core-auth/domain/sede-access';
import { cop } from '../../finance/domain/money.util';
import type { ZonaDomicilioData } from '../domain/zona-domicilio';
import {
  ZONA_DOMICILIO_REPOSITORY,
  type ZonaDomicilioRepository,
} from '../domain/repositories/zona-domicilio.repository';

/**
 * Zonas de domicilio con tarifa fija, por sede.
 *
 * Es a propósito lo más simple que puede ser: un nombre y un precio. La
 * decisión de no calcular por kilómetros está explicada en
 * `domain/delivery.constants.ts` y no conviene revolverla.
 */
@Injectable()
export class DeliveryZonesService {
  constructor(
    @Inject(ZONA_DOMICILIO_REPOSITORY)
    private readonly zonas: ZonaDomicilioRepository,
  ) {}

  list(sedeId: string, includeInactive = false): Promise<ZonaDomicilioData[]> {
    return this.zonas.listarDeSede(sedeId, !includeInactive);
  }

  /** Con `user`, exige acceso a la sede de la zona (403 si es ajena). */
  async getOrFail(id: string, user?: SedeScopeUser): Promise<ZonaDomicilioData> {
    const doc = await this.zonas.buscarPorId(id);
    if (!doc) throw new NotFoundException('Zona de domicilio no encontrada');
    if (user) assertSedeAccess(user, doc.sedeId);
    return doc;
  }

  create(dto: CreateDeliveryZoneDto): Promise<ZonaDomicilioData> {
    return this.zonas.crear({
      sedeId: dto.sedeId,
      name: dto.name.trim(),
      fee: cop(dto.fee),
      active: dto.active ?? true,
    });
  }

  async update(
    id: string,
    dto: UpdateDeliveryZoneDto,
    user: SedeScopeUser,
  ): Promise<ZonaDomicilioData> {
    await this.getOrFail(id, user);
    const zona = await this.zonas.actualizar(id, {
      name: dto.name !== undefined ? dto.name.trim() : undefined,
      fee: dto.fee !== undefined ? cop(dto.fee) : undefined,
      active: dto.active,
    });
    if (!zona) throw new NotFoundException('Zona de domicilio no encontrada');
    return zona;
  }

  async deactivate(id: string, user: SedeScopeUser): Promise<{ ok: boolean }> {
    await this.getOrFail(id, user);
    await this.zonas.actualizar(id, { active: false });
    return { ok: true };
  }

  /**
   * Carga la zona que se va a cobrar en una venta.
   *
   * Devuelve `null` si no existe, está desactivada, o es de OTRA sede. Lo
   * último importa: cada sede tiene sus tarifas, y cobrar la de Laureles desde
   * la sede del sur sería cobrar de menos sin que nadie lo note.
   */
  async refFor(
    zoneId: string | undefined,
    sedeId: string,
  ): Promise<ZoneRef | null> {
    if (!zoneId) return null;
    const doc = await this.zonas.buscarPorId(zoneId);
    if (!doc || !doc.active) return null;
    if (doc.sedeId !== sedeId) return null;
    return { id: doc.id, name: doc.name, fee: doc.fee };
  }
}
