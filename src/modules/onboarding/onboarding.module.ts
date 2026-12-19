import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { InventoryModule } from '../inventory/inventory.module';
import { RestaurantModule } from '../restaurant/restaurant.module';
import { SedesModule } from '../sedes/sedes.module';
import { OnboardingService } from './application/onboarding.service';
import { OnboardingController } from './infrastructure/onboarding.controller';

/** Plantillas de menú y catálogo de ejemplo por tipo de negocio (ítem 6.6). */
@Module({
  imports: [
    CatalogModule,
    InventoryModule,
    RestaurantModule,
    SedesModule,
  ],
  controllers: [OnboardingController],
  providers: [OnboardingService],
})
export class OnboardingModule {}
