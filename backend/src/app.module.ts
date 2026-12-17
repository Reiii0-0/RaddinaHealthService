import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from './db';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { MedicinesModule } from './modules/medicines/medicines.module';
import { SuppliersModule } from './modules/suppliers/suppliers.module';
import { InvoicesModule } from './modules/invoices/invoices.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { SalesModule } from './modules/sales/sales.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { ProcurementModule } from './modules/procurement/procurement.module';
import { MailModule } from './modules/mail/mail.module';
import { ExpensesModule } from './modules/expenses/expenses.module';
import { MarketplaceModule } from './modules/marketplace/marketplace.module';
import { HealthController } from './health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot({
      skipIf: () => process.env.NODE_ENV === 'test',
      throttlers: [{ ttl: 60000, limit: 300 }],
    }),
    DatabaseModule,
    AuthModule,
    UsersModule,
    CategoriesModule,
    MedicinesModule,
    SuppliersModule,
    InvoicesModule,
    InventoryModule,
    SalesModule,
    AnalyticsModule,
    ProcurementModule,
    MailModule,
    ExpensesModule,
    MarketplaceModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}

