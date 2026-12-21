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
import { JwtAuthGuard, Roles, RolesGuard } from '../../common';
import { AnalyticsService, ParetoRecalculateResponse } from './analytics.service';
import { reportPeriod } from './report-period';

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
    const period = reportPeriod(dateFrom, dateTo);
    return this.analyticsService.getFinancialReport(period.dateFrom, period.dateTo);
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

}
