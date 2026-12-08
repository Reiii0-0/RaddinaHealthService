import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ParetoItemAnalyticsDto } from '@shared/api-contracts';
import { FinancialReportDto } from '@shared/api-contracts';
import { addJakartaDaysIso, JwtAuthGuard, Roles, RolesGuard, toJakartaDateIso } from '../../common';
import { AnalyticsService, ParetoRecalculateResponse } from './analytics.service';

@Controller('api/v1/analytics')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('OWNER', 'PHARMACIST')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('pareto')
  async getPareto(
    @Query('days') days?: string,
  ): Promise<ParetoItemAnalyticsDto[]> {
    const parsedDays = this.parseDays(days);
    return this.analyticsService.getParetoAnalytics(parsedDays);
  }

  @Get('financial-report')
  async getFinancialReport(
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ): Promise<FinancialReportDto> {
    const end = dateTo ?? toJakartaDateIso();
    const start = dateFrom ?? addJakartaDaysIso(-29);
    this.validateReportDate(start, 'dateFrom');
    this.validateReportDate(end, 'dateTo');
    if (start > end) {
      throw new BadRequestException('Rentang laporan keuangan tidak valid. Tanggal awal harus sama dengan atau sebelum tanggal akhir.');
    }
    const days = Math.floor((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
    if (days > 366) {
      throw new BadRequestException('Rentang laporan keuangan maksimal 366 hari. Pilih periode yang lebih pendek.');
    }
    return this.analyticsService.getFinancialReport(start, end);
  }

  @Post('pareto/recalculate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'PHARMACIST')
  async recalculatePareto(
    @Query('days') days?: string,
    @Body() body?: { days?: unknown },
  ): Promise<ParetoRecalculateResponse> {
    const parsedDays = this.parseDays(days ?? body?.days);
    return this.analyticsService.recalculateAndPersistPareto(parsedDays);
  }
  private parseDays(value: unknown): number {
    if (value === undefined || value === null || value === '') return 90;
    if ((typeof value !== 'string' && typeof value !== 'number') || !Number.isInteger(Number(value)) || Number(value) < 1 || Number(value) > 3650) {
      throw new BadRequestException('Periode analitik gagal divalidasi. Jumlah hari harus berupa bilangan bulat 1 sampai 3.650. Pilih periode yang sah.');
    }
    return Number(value);
  }

  private validateReportDate(value: string, field: string): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
      throw new BadRequestException(`Filter laporan keuangan gagal. ${field} harus berupa tanggal YYYY-MM-DD yang sah.`);
    }
  }
}
