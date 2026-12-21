import { Body, Controller, Get, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import { IsBoolean, IsString, Matches } from 'class-validator';
import type { DispensingConfigDto, PrescriptionLookupDto } from '@shared/api-contracts';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ActiveSipaGuard } from '../../common/guards/active-sipa.guard';
import { SatusehatPrescriptionsService } from './satusehat-prescriptions.service';

class LookupPrescriptionDto {
  @IsString()
  @Matches(/^[A-Za-z0-9-]{1,64}$/, { message: 'Masukkan nomor resep yang terdiri dari huruf, angka, atau tanda hubung.' })
  number!: string;
}

class ConfirmPrescriptionDto extends LookupPrescriptionDto {
  @IsBoolean()
  patientConfirmed!: boolean;
}

@Controller('api/v1/dispensings')
@UseGuards(JwtAuthGuard, ActiveSipaGuard)
export class SatusehatPrescriptionsController {
  constructor(private readonly service: SatusehatPrescriptionsService) {}

  @Get('config')
  @Header('Cache-Control', 'no-store')
  config(): DispensingConfigDto {
    return { mode: this.service.mode };
  }

  @Post('lookup')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  lookup(@Body() dto: LookupPrescriptionDto, @CurrentUser('id') userId: string): Promise<PrescriptionLookupDto> {
    return this.service.lookup(dto.number, userId);
  }

  @Post('confirm')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  confirm(@Body() dto: ConfirmPrescriptionDto, @CurrentUser('id') userId: string): Promise<PrescriptionLookupDto> {
    return this.service.confirm(dto.number, dto.patientConfirmed, userId);
  }
}
