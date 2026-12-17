import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ActiveSipaGuard,
  CurrentUser,
  JwtAuthGuard,
  JwtUserPayload,
  Roles,
  RolesGuard,
} from '../../common';
import { CreatePurchaseOrderDto } from './dto/create-purchase-order.dto';
import {
  PurchaseOrderDetailDto,
  PurchaseOrdersService,
} from './purchase-orders.service';

@Controller('api/v1/procurement/purchase-orders')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('OWNER', 'PHARMACIST')
export class PurchaseOrdersController {
  constructor(
    private readonly purchaseOrdersService: PurchaseOrdersService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(RolesGuard, ActiveSipaGuard)
  @Roles('PHARMACIST')
  async create(
    @Body() dto: CreatePurchaseOrderDto,
    @CurrentUser() user: JwtUserPayload,
  ): Promise<PurchaseOrderDetailDto> {
    return this.purchaseOrdersService.createPurchaseOrder(dto, user);
  }

  @Post(':id/resend')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RolesGuard, ActiveSipaGuard)
  @Roles('PHARMACIST')
  async resend(
    @Param('id') id: string,
    @Headers('idempotency-key') rawKey: unknown,
  ): Promise<PurchaseOrderDetailDto> {
    if (rawKey !== undefined && (typeof rawKey !== 'string' || rawKey.length > 128)) {
      throw new BadRequestException(
        'Kirim ulang email gagal karena Idempotency-Key harus berupa teks maksimal 128 karakter. Gunakan arsip SP dan buat kunci baru untuk percobaan email yang pasti gagal.',
      );
    }
    return this.purchaseOrdersService.resendPurchaseOrder(id, typeof rawKey === 'string' ? rawKey : undefined);
  }

  @Get()
  async findAll(): Promise<PurchaseOrderDetailDto[]> {
    return this.purchaseOrdersService.findAllPurchaseOrders();
  }

  @Get(':id')
  async findOne(@Param('id') id: string): Promise<PurchaseOrderDetailDto> {
    return this.purchaseOrdersService.findOnePurchaseOrder(id);
  }
}
