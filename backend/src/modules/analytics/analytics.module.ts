import { Module } from '@nestjs/common';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { ParetoEngine } from './pareto.engine';
import { OutletOverviewController } from './outlet-overview.controller';

@Module({
  controllers: [AnalyticsController, OutletOverviewController],
  providers: [AnalyticsService, ParetoEngine],
  exports: [AnalyticsService, ParetoEngine],
})
export class AnalyticsModule {}
