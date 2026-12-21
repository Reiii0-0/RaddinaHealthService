import { Controller, ForbiddenException, Get, Header, Query, UseGuards } from '@nestjs/common';
import type { OutletOverviewDto, OutletOverviewTotalsDto } from '@shared/api-contracts';
import { and, countDistinct, eq, gte, lte, sql } from 'drizzle-orm';
import { CurrentUser, JwtAuthGuard, Roles, RolesGuard } from '../../common';
import { CentralWorkspace } from '../../common/decorators/central-workspace.decorator';
import { SQL_JAKARTA_TODAY } from '../../common/timezone';
import { db, operationalDatabase, type DrizzleDB } from '../../db';
import { expenseEntries, medicineBatches, medicines, pbfInvoices } from '../../db/schema';
import { outletSelection, workspaceAccount } from '../outlets/outlet-access';
import { financialSalesLines, reportPeriod } from './report-period';

@Controller('api/v1/outlets')
@CentralWorkspace()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('OWNER')
export class OutletOverviewController {
  @Get('overview')
  @Header('Cache-Control', 'private, no-store')
  async getOverview(
    @CurrentUser('id') userId: string,
    @Query('outletId') outletId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ): Promise<OutletOverviewDto> {
    const period = reportPeriod(dateFrom, dateTo);
    const [account] = await workspaceAccount(db, userId);
    if (account?.staffPharmacyId) {
      throw new ForbiddenException('Ringkasan apotek tersedia untuk pemilik.');
    }
    const outlets = account
      ? await outletSelection(db, userId, null)
      : [{ id: null, name: 'Ruang kerja lama' }];

    const filter = outletId || null;
    const selected = filter ? outlets.filter(outlet => outlet.id === filter) : outlets;
    if (filter && selected.length === 0) {
      throw new ForbiddenException('Apotek yang dipilih berada di luar akses pemilik ini.');
    }

    const rows: OutletOverviewDto['rows'] = [];
    const totals: OutletOverviewTotalsDto = {
      revenue: 0, costOfGoodsSold: 0, transactionCount: 0, expenseTotal: 0,
      unpaidInvoiceTotal: 0, unpaidInvoiceCount: 0, lowStockProducts: 0, outOfStockProducts: 0,
    };

    for (const outlet of selected) {
      const outletTotals = await this.readTotals(outlet.id ? operationalDatabase(outlet.id) : db, period);
      rows.push({ ...outlet, totals: outletTotals });
      for (const key of Object.keys(totals) as Array<keyof OutletOverviewTotalsDto>) {
        totals[key] += outletTotals[key];
      }
    }

    return { period, filter, outlets, totals, rows };
  }

  private async readTotals(database: DrizzleDB, { dateFrom, dateTo }: OutletOverviewDto['period']): Promise<OutletOverviewTotalsDto> {
    return database.transaction(async tx => {
      const { lines } = financialSalesLines(tx, dateFrom, dateTo);
      const [sales] = await tx.select({
        revenue: sql`coalesce(sum(${lines.revenue}), 0)`.mapWith(Number),
        costOfGoodsSold: sql`coalesce(sum(${lines.costOfGoodsSold}), 0)`.mapWith(Number),
        transactionCount: countDistinct(lines.saleId),
      }).from(lines);

      const [expenses] = await tx.select({
        expenseTotal: sql`coalesce(sum(${expenseEntries.amount}), 0)`.mapWith(Number),
      }).from(expenseEntries)
        .where(and(gte(expenseEntries.expenseDate, dateFrom), lte(expenseEntries.expenseDate, dateTo)));

      const [unpaid] = await tx.select({
        unpaidInvoiceTotal: sql`coalesce(sum(${pbfInvoices.totalAmount}), 0)`.mapWith(Number),
        unpaidInvoiceCount: countDistinct(pbfInvoices.id),
      }).from(pbfInvoices).where(eq(pbfInvoices.paymentStatus, 'UNPAID'));

      const activeStock = tx
        .select({
          medicineId: medicineBatches.medicineId,
          quantity: sql<number>`sum(${medicineBatches.currentStock})`.as('quantity'),
        }).from(medicineBatches)
        .where(sql`${medicineBatches.expiryDate} > ${SQL_JAKARTA_TODAY}`)
        .groupBy(medicineBatches.medicineId).as('eligible_stock');
      const [stock] = await tx.select({
        lowStockProducts: sql`count(*) filter (
          where ${activeStock.quantity} > 0 and ${activeStock.quantity} <= ${medicines.minStockBaseUnit}
        )`.mapWith(Number),
        outOfStockProducts: sql`count(*) filter (where coalesce(${activeStock.quantity}, 0) = 0)`.mapWith(Number),
      }).from(medicines)
        .leftJoin(activeStock, eq(activeStock.medicineId, medicines.id))
        .where(eq(medicines.isActive, true));

      return { ...sales, ...expenses, ...unpaid, ...stock };
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }
}
