import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { createReadStream } from 'fs';
import {
  CurrentUser,
  JwtUserPayload,
} from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import {
  createMulterDiskOptions,
  FileSignatureValidationPipe,
} from '../../common/pipes/file-signature-validation.pipe';
import { CreateInvoiceDto } from './dto/create-invoice.dto';
import { InvoicesService, PbfInvoiceDetailDto } from './invoices.service';

@Controller('api/v1/invoices')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('OWNER', 'PHARMACIST')
export class InvoicesController {
  constructor(private readonly invoicesService: InvoicesService) {}

  @Get()
  async findAll(
    @Query('supplierId') supplierId?: string,
    @Query('paymentStatus') paymentStatus?: string,
  ): Promise<PbfInvoiceDetailDto[]> {
    return this.invoicesService.findAll({ supplierId, paymentStatus });
  }

  @Get(':id/scan')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('OWNER', 'PHARMACIST')
  async getScan(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const resolved = await this.invoicesService.resolveScanFile(id);
    const safeDispositionName = resolved.fileName.replace(/["\\\r\n]/g, '');

    res.setHeader('Content-Type', resolved.contentType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${safeDispositionName}"`,
    );

    return new StreamableFile(createReadStream(resolved.absolutePath));
  }

  @Get(':id')
  async findOne(@Param('id') id: string): Promise<PbfInvoiceDetailDto> {
    return this.invoicesService.findOne(id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('OWNER', 'PHARMACIST')
  async create(
    @Body() dto: CreateInvoiceDto,
    @CurrentUser() user: JwtUserPayload,
  ): Promise<PbfInvoiceDetailDto> {
    return this.invoicesService.create(dto, user);
  }

  @Post(':id/scan')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('OWNER', 'PHARMACIST')
  @UseInterceptors(FileInterceptor('file', createMulterDiskOptions('invoices')))
  async uploadScan(
    @Param('id') id: string,
    @UploadedFile(new FileSignatureValidationPipe('IMAGE_OR_PDF'))
    file: Express.Multer.File,
  ): Promise<PbfInvoiceDetailDto> {
    return this.invoicesService.uploadScan(id, file);
  }
}
