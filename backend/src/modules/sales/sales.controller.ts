import {
  BadRequestException,
  Body,
  Headers,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { FefoItemPreviewDto, PaginatedResponse, SaleSummaryDto } from '@shared/api-contracts';
import { CurrentUser, JwtAuthGuard, JwtUserPayload } from '../../common';
import { CheckoutSaleDto } from './dto/checkout-sale.dto';
import { PreviewFefoDto } from './dto/preview-fefo.dto';
import { SalesDetailResponse, SalesService } from './sales.service';

@Controller('api/v1/sales')
@UseGuards(JwtAuthGuard)
export class SalesController {
  constructor(private readonly salesService: SalesService) {}

  @Post('preview-fefo')
  @HttpCode(HttpStatus.OK)
  async previewFefo(
    @Body() dto: PreviewFefoDto,
  ): Promise<FefoItemPreviewDto[]> {
    return this.salesService.previewFefo(dto);
  }

  @Post('checkout')
  @HttpCode(HttpStatus.CREATED)
  async checkout(
    @Body() dto: CheckoutSaleDto,
    @Headers('idempotency-key') headerKey: string | undefined,
    @CurrentUser() user: JwtUserPayload,
  ): Promise<SalesDetailResponse> {
    if (headerKey !== undefined) {
      if (typeof headerKey !== 'string' || (dto.idempotencyKey !== undefined && dto.idempotencyKey !== headerKey)) {
        throw new BadRequestException('Checkout gagal. Kunci transaksi pada header dan isi permintaan berbeda. Kirim satu kunci transaksi yang sama.');
      }
      dto.idempotencyKey = headerKey;
    }
    return this.salesService.checkout(dto, user.id, user.role === 'CASHIER');
  }

  @Get()
  async findAll(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
    @CurrentUser() user?: JwtUserPayload,
  ): Promise<PaginatedResponse<SaleSummaryDto>> {
    return this.salesService.findAll({
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      search,
    }, user?.role === 'CASHIER' ? user.id : undefined);
  }

  @Get(':id')
  async findOne(@Param('id') id: string, @CurrentUser() user: JwtUserPayload): Promise<SalesDetailResponse> {
    return this.salesService.findOne(id, user.role === 'CASHIER' ? user.id : undefined);
  }
}
