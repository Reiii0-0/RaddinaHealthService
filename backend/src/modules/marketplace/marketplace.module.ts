import { Module } from '@nestjs/common';
import { MarketplaceController, MarketplaceOffersController } from './marketplace.controller';
import { MarketplaceService } from './marketplace.service';

@Module({
  controllers: [MarketplaceController, MarketplaceOffersController],
  providers: [MarketplaceService],
})
export class MarketplaceModule {}
