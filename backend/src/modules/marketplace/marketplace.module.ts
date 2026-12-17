import { Module } from '@nestjs/common';
import { ProcurementModule } from '../procurement/procurement.module';
import { MarketplaceController, MarketplaceOffersController } from './marketplace.controller';
import { MarketplacePurchaseRequestsController } from './marketplace-purchase-requests.controller';
import { MarketplaceService } from './marketplace.service';

@Module({
  imports: [ProcurementModule],
  controllers: [MarketplaceController, MarketplaceOffersController, MarketplacePurchaseRequestsController],
  providers: [MarketplaceService],
})
export class MarketplaceModule {}
