import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { InvoiceMatchingService } from '../application/invoice-matching.service';
import {
  CreateSupplierAliasDto,
  UpdateSupplierAliasDto,
} from '../application/dto/invoice-scan.dto';
import { RequirePermissions } from '../../core-auth/infrastructure/decorators/require-permissions.decorator';
import { RequireFeature } from '../../core-auth/infrastructure/decorators/require-feature.decorator';
import { PERMISSIONS } from '../../core-auth/domain/permissions';
import { PLAN_FEATURES } from '../../control/domain/plans';

/**
 * Cómo llama cada proveedor a cada insumo ("AZUCAR IMPERIAL MORENA 2.5KG" es
 * la Azúcar morena, y trae 2.500 g).
 *
 * Va con la capacidad de compras, igual que las facturas por foto, que es de
 * donde se aprenden. Verlos pide ver inventario; tocarlos, gestionar compras.
 */
@RequireFeature(PLAN_FEATURES.PURCHASING)
@Controller('supplier-aliases')
export class NombresProveedorController {
  constructor(private readonly matching: InvoiceMatchingService) {}

  @RequirePermissions(PERMISSIONS.INVENTORY_VIEW)
  @Get()
  list(
    @Query('productId') productId?: string,
    @Query('supplierId') supplierId?: string,
  ) {
    return this.matching.listarNombres({ productId, supplierId });
  }

  @RequirePermissions(PERMISSIONS.PURCHASING_MANAGE)
  @Post()
  create(@Body() dto: CreateSupplierAliasDto) {
    return this.matching.crearNombre(dto);
  }

  @RequirePermissions(PERMISSIONS.PURCHASING_MANAGE)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateSupplierAliasDto) {
    return this.matching.actualizarNombre(id, dto);
  }

  @RequirePermissions(PERMISSIONS.PURCHASING_MANAGE)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.matching.borrarNombre(id);
  }
}
