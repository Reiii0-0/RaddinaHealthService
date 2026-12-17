import { Module } from '@nestjs/common';
import { InvoicesController } from './invoices.controller';
import { InvoicesService } from './invoices.service';
import { MarketplacePurchaseOrderReceiptsController } from './marketplace-purchase-order-receipts.controller';

@Module({
  controllers: [InvoicesController, MarketplacePurchaseOrderReceiptsController],
  providers: [InvoicesService],
  exports: [InvoicesService],
})
export class InvoicesModule {}
