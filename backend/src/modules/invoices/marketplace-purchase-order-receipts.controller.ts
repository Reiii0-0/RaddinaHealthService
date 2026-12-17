import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { API_ROUTES, CreateMarketplaceReceiptResponseDto } from '@shared/api-contracts';
import { CurrentUser, JwtUserPayload } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CreateMarketplaceReceiptDto } from './dto/create-marketplace-receipt.dto';
import { InvoicesService } from './invoices.service';

@Controller(API_ROUTES.PROCUREMENT.PURCHASE_ORDERS)
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('OWNER', 'PHARMACIST')
export class MarketplacePurchaseOrderReceiptsController {
  constructor(private readonly invoicesService: InvoicesService) {}

  @Get(':purchaseOrderId/receipt-context')
  getReceiptContext(@Param('purchaseOrderId') purchaseOrderId: string) {
    return this.invoicesService.getMarketplaceReceiptContext(purchaseOrderId);
  }

  @Post(':purchaseOrderId/receipts')
  async createReceipt(
    @Param('purchaseOrderId') purchaseOrderId: string,
    @Headers('idempotency-key') rawIdempotencyKey: unknown,
    @Body() dto: CreateMarketplaceReceiptDto,
    @CurrentUser() user: JwtUserPayload,
    @Res() response: Response,
  ): Promise<void> {
    if (typeof rawIdempotencyKey !== 'string' || !/^[!-~]{1,128}$/u.test(rawIdempotencyKey)) {
      throw new BadRequestException({
        errorCode: 'BAD_REQUEST',
        message: 'Faktur belum diproses karena Idempotency-Key wajib berisi 1 sampai 128 karakter cetak tanpa spasi. Buat satu kunci lalu kirim ulang faktur.',
      });
    }
    const result: CreateMarketplaceReceiptResponseDto =
      await this.invoicesService.createMarketplaceReceipt(
        purchaseOrderId,
        rawIdempotencyKey,
        dto,
        user,
      );
    response
      .setHeader('Location', API_ROUTES.INVOICES.DETAIL(result.invoice.id))
      .status(result.replayed ? 200 : 201)
      .json(result);
  }
}
