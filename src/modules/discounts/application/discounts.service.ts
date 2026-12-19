import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { CreateDiscountDto } from './dto/create-discount.dto';
import { UpdateDiscountDto } from './dto/update-discount.dto';
import { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import { assertSedeAccess } from '../../core-auth/domain/sede-access';
import type { DescuentoData } from '../domain/discount';
import {
  DESCUENTO_REPOSITORY,
  type DescuentoRepository,
} from '../domain/repositories/descuento.repository';

@Injectable()
export class DiscountsService {
  constructor(
    @Inject(DESCUENTO_REPOSITORY)
    private readonly descuentos: DescuentoRepository,
  ) {}

  /** Descuentos de una sede (los activos y los inactivos, para la administración). */
  list(sedeId: string, user: JwtUser): Promise<DescuentoData[]> {
    assertSedeAccess(user, sedeId);
    return this.descuentos.listarDeSede(sedeId);
  }

  create(dto: CreateDiscountDto, user: JwtUser): Promise<DescuentoData> {
    assertSedeAccess(user, dto.sedeId);
    return this.descuentos.crear({
      sedeId: dto.sedeId,
      name: dto.name,
      type: dto.type,
      value: dto.value,
      active: dto.active ?? true,
    });
  }

  async update(id: string, dto: UpdateDiscountDto, user: JwtUser): Promise<DescuentoData> {
    const discount = await this.getOrFail(id);
    assertSedeAccess(user, discount.sedeId);
    const actualizado = await this.descuentos.actualizar(id, {
      name: dto.name,
      type: dto.type,
      value: dto.value,
      active: dto.active,
    });
    if (!actualizado) throw new NotFoundException('Descuento no encontrado');
    return actualizado;
  }

  async remove(id: string, user: JwtUser): Promise<{ ok: true }> {
    const discount = await this.getOrFail(id);
    assertSedeAccess(user, discount.sedeId);
    await this.descuentos.eliminar(id);
    return { ok: true };
  }

  private async getOrFail(id: string): Promise<DescuentoData> {
    const discount = await this.descuentos.buscarPorId(id);
    if (!discount) throw new NotFoundException('Descuento no encontrado');
    return discount;
  }
}
