import { SatusehatPrescriptionsModule } from './modules/satusehat-prescriptions/satusehat-prescriptions.module';
import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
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
import { HealthController } from './health.controller';
import { OutletInterceptor } from './common/outlet.interceptor';
import { OutletsModule } from './modules/outlets/outlets.module';
import { MarketplaceModule } from './modules/marketplace/marketplace.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot({
      skipIf: () => process.env.NODE_ENV === 'test',
      throttlers: [{ ttl: 60000, limit: 300 }],
    }),
    DatabaseModule,
    AuthModule,
    OutletsModule,
    UsersModule,
    CategoriesModule,
    MedicinesModule,
    SatusehatPrescriptionsModule,
    SuppliersModule,
    InvoicesModule,
    InventoryModule,
    SalesModule,
    AnalyticsModule,
    ProcurementModule,
    MarketplaceModule,
    MailModule,
    ExpensesModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_INTERCEPTOR, useClass: OutletInterceptor },
  ],
})
export class AppModule {}

