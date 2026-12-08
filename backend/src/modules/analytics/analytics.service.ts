import { Inject, Injectable } from '@nestjs/common';
import { and, asc, countDistinct, desc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import { FinancialReportDto, ParetoItemAnalyticsDto } from '@shared/api-contracts';
import { DRIZZLE_DB, DrizzleDB } from '../../db';
import {
  medicines,
  expenseEntries,
  pbfInvoices,
  saleItemBatchAllocations,
  saleItems,
  salesTransactions,
  suppliers,
  users,
} from '../../db/schema';
import { ParetoEngine } from './pareto.engine';

export interface ParetoRecalculateResponse {
  message: string;
  updatedCount: number;
  days: number;
  summary: {
    classA: number;
    classB: number;
    classC: number;
  };
  items: ParetoItemAnalyticsDto[];
}

@Injectable()
export class AnalyticsService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleDB,
    private readonly paretoEngine: ParetoEngine,
  ) {}

  /**
   * Mengambil daftar peringkat analitik Pareto ABC seluruh obat aktif.
   */
  async getParetoAnalytics(days = 90): Promise<ParetoItemAnalyticsDto[]> {
    return this.paretoEngine.calculatePareto({ days });
  }

  async getFinancialReport(dateFrom: string, dateTo: string): Promise<FinancialReportDto> {
    const fromInstant = sql`(${dateFrom}::timestamp AT TIME ZONE 'Asia/Jakarta')`;
    const untilInstant = sql`((${dateTo}::date + 1)::timestamp AT TIME ZONE 'Asia/Jakarta')`;
    const saleDateConditions = and(
      gte(salesTransactions.createdAt, fromInstant),
      lt(salesTransactions.createdAt, untilInstant),
    );

    // Round each sale item's batch-allocated cost to whole Rupiah before aggregating.
    // The allocation snapshot preserves the purchase cost that applied at the sale time.
    const allocationCosts = this.db
      .select({
        saleItemId: saleItemBatchAllocations.saleItemId,
        costOfGoodsSold: sql<number>`round(coalesce(sum(${saleItemBatchAllocations.allocatedBaseQty} * ${saleItemBatchAllocations.unitCostPriceSnapshot}), 0))`.as('cost_of_goods_sold'),
      })
      .from(saleItemBatchAllocations)
      .innerJoin(saleItems, eq(saleItemBatchAllocations.saleItemId, saleItems.id))
      .innerJoin(salesTransactions, eq(saleItems.saleId, salesTransactions.id))
      .where(saleDateConditions)
      .groupBy(saleItemBatchAllocations.saleItemId)
      .as('allocation_costs');

    const lines = this.db
      .select({
        saleId: saleItems.saleId,
        medicineId: saleItems.medicineId,
        revenue: saleItems.subtotal,
        quantityBase: saleItems.totalBaseQty,
        costOfGoodsSold: sql<number>`coalesce(${allocationCosts.costOfGoodsSold}, 0)`.as('cost_of_goods_sold'),
        businessDate: sql<string>`(${salesTransactions.createdAt} AT TIME ZONE 'Asia/Jakarta')::date::text`.as('business_date'),
      })
      .from(saleItems)
      .innerJoin(salesTransactions, eq(saleItems.saleId, salesTransactions.id))
      .leftJoin(allocationCosts, eq(allocationCosts.saleItemId, saleItems.id))
      .where(saleDateConditions)
      .as('sale_lines');

    const expenseDateConditions = and(gte(expenseEntries.expenseDate, dateFrom), lte(expenseEntries.expenseDate, dateTo));
    const [summaryRows, dailyRows, paymentRows, productRows, purchaseRows, liabilityRows, invoiceRows, expenseSummaryRows, expenseRows] = await Promise.all([
      this.db.select({
        revenue: sql<number>`coalesce(sum(${lines.revenue}), 0)`,
        costOfGoodsSold: sql<number>`coalesce(sum(${lines.costOfGoodsSold}), 0)`,
        transactionCount: countDistinct(lines.saleId),
      }).from(lines),
      this.db.select({
        date: lines.businessDate,
        revenue: sql<number>`coalesce(sum(${lines.revenue}), 0)`,
        costOfGoodsSold: sql<number>`coalesce(sum(${lines.costOfGoodsSold}), 0)`,
        transactions: countDistinct(lines.saleId),
      }).from(lines).groupBy(lines.businessDate).orderBy(asc(lines.businessDate)),
      this.db.select({
        method: salesTransactions.paymentMethod,
        transactions: countDistinct(salesTransactions.id),
        revenue: sql<number>`coalesce(sum(${salesTransactions.totalAmount}), 0)`,
      }).from(salesTransactions).where(saleDateConditions)
        .groupBy(salesTransactions.paymentMethod).orderBy(asc(salesTransactions.paymentMethod)),
      this.db.select({
        medicineId: medicines.id,
        medicineName: medicines.name,
        sku: medicines.sku,
        quantityBase: sql<number>`coalesce(sum(${lines.quantityBase}), 0)`,
        revenue: sql<number>`coalesce(sum(${lines.revenue}), 0)`,
        costOfGoodsSold: sql<number>`coalesce(sum(${lines.costOfGoodsSold}), 0)`,
      }).from(lines).innerJoin(medicines, eq(lines.medicineId, medicines.id))
        .groupBy(medicines.id, medicines.name, medicines.sku)
        .orderBy(desc(sql`sum(${lines.revenue})`), asc(medicines.name)).limit(10),
      this.db.select({
        date: pbfInvoices.invoiceDate,
        total: sql<number>`coalesce(sum(${pbfInvoices.totalAmount}), 0)`,
        count: countDistinct(pbfInvoices.id),
      }).from(pbfInvoices)
        .where(and(gte(pbfInvoices.invoiceDate, dateFrom), lte(pbfInvoices.invoiceDate, dateTo)))
        .groupBy(pbfInvoices.invoiceDate).orderBy(asc(pbfInvoices.invoiceDate)),
      this.db.select({
        unpaidInvoiceTotal: sql<number>`coalesce(sum(${pbfInvoices.totalAmount}), 0)`,
        overdueInvoiceTotal: sql<number>`coalesce(sum(case when ${pbfInvoices.dueDate} < ${dateTo} then ${pbfInvoices.totalAmount} else 0 end), 0)`,
        unpaidInvoiceCount: countDistinct(pbfInvoices.id),
        overdueInvoiceCount: sql<number>`count(*) filter (where ${pbfInvoices.dueDate} < ${dateTo})`,
      }).from(pbfInvoices).where(eq(pbfInvoices.paymentStatus, 'UNPAID')),
      this.db.select({
        id: pbfInvoices.id,
        invoiceNumber: pbfInvoices.invoiceNumber,
        supplierName: suppliers.name,
        invoiceDate: pbfInvoices.invoiceDate,
        dueDate: pbfInvoices.dueDate,
        totalAmount: pbfInvoices.totalAmount,
        paymentStatus: pbfInvoices.paymentStatus,
      }).from(pbfInvoices).innerJoin(suppliers, eq(pbfInvoices.supplierId, suppliers.id))
        .where(eq(pbfInvoices.paymentStatus, 'UNPAID'))
        .orderBy(asc(pbfInvoices.dueDate), desc(pbfInvoices.invoiceDate)).limit(25),
      this.db.select({ expenseTotal: sql<number>`coalesce(sum(${expenseEntries.amount}), 0)` })
        .from(expenseEntries).where(expenseDateConditions),
      this.db.select({
        id: expenseEntries.id,
        expenseDate: expenseEntries.expenseDate,
        category: expenseEntries.category,
        description: expenseEntries.description,
        amount: expenseEntries.amount,
        paymentMethod: expenseEntries.paymentMethod,
        recordedByFullName: users.fullName,
      }).from(expenseEntries).innerJoin(users, eq(expenseEntries.recordedByUserId, users.id))
        .where(expenseDateConditions)
        .orderBy(desc(expenseEntries.expenseDate), desc(expenseEntries.createdAt), asc(expenseEntries.description)),
    ]);

    const summary = summaryRows[0];
    const revenue = asAmount(summary?.revenue);
    const costOfGoodsSold = asAmount(summary?.costOfGoodsSold);
    const grossProfit = revenue - costOfGoodsSold;
    const transactionCount = asAmount(summary?.transactionCount);
    const liabilities = liabilityRows[0];
    const expenseTotal = asAmount(expenseSummaryRows[0]?.expenseTotal);

    return {
      period: { dateFrom, dateTo, timeZone: 'Asia/Jakarta' },
      summary: {
        revenue,
        costOfGoodsSold,
        grossProfit,
        grossMarginPercent: revenue === 0 ? 0 : roundToTwoDecimals((grossProfit / revenue) * 100),
        transactionCount,
        averageTransactionValue: transactionCount === 0 ? 0 : Math.round(revenue / transactionCount),
        purchaseTotal: purchaseRows.reduce((total, row) => total + asAmount(row.total), 0),
        expenseTotal,
        operatingResultAfterRecordedExpenses: grossProfit - expenseTotal,
        unpaidInvoiceTotal: asAmount(liabilities?.unpaidInvoiceTotal),
        overdueInvoiceTotal: asAmount(liabilities?.overdueInvoiceTotal),
        unpaidInvoiceCount: asAmount(liabilities?.unpaidInvoiceCount),
        overdueInvoiceCount: asAmount(liabilities?.overdueInvoiceCount),
      },
      dailyTrend: dailyRows.map((row) => {
        const dayRevenue = asAmount(row.revenue);
        const dayCost = asAmount(row.costOfGoodsSold);
        return {
          date: row.date,
          revenue: dayRevenue,
          costOfGoodsSold: dayCost,
          grossProfit: dayRevenue - dayCost,
          transactions: asAmount(row.transactions),
        };
      }),
      paymentBreakdown: paymentRows.map((row) => ({
        method: row.method,
        transactions: asAmount(row.transactions),
        revenue: asAmount(row.revenue),
      })),
      topProducts: productRows.map((row) => {
        const productRevenue = asAmount(row.revenue);
        const productCost = asAmount(row.costOfGoodsSold);
        return {
          medicineId: row.medicineId,
          medicineName: row.medicineName,
          sku: row.sku,
          quantityBase: asAmount(row.quantityBase),
          revenue: productRevenue,
          costOfGoodsSold: productCost,
          grossProfit: productRevenue - productCost,
        };
      }),
      purchasesByDay: purchaseRows.map((row) => ({
        date: row.date,
        total: asAmount(row.total),
        count: asAmount(row.count),
      })),
      expenses: expenseRows.map((row) => ({ ...row, amount: asAmount(row.amount) })),
      outstandingInvoices: invoiceRows.map((row) => ({
        ...row,
        totalAmount: asAmount(row.totalAmount),
        paymentStatus: row.paymentStatus,
      })),
    };
  }

  /**
   * Menghitung ulang klasifikasi Pareto ABC berdasarkan omzet 90 hari terakhir,
   * lalu memperbarui kolom medicines.pareto_class di basis data secara massal.
   */
  async recalculateAndPersistPareto(
    days = 90,
  ): Promise<ParetoRecalculateResponse> {
    const items = await this.paretoEngine.calculatePareto({ days });

    let classA = 0;
    let classB = 0;
    let classC = 0;

    await this.db.transaction(async (tx) => {
      for (const item of items) {
        if (item.paretoClass === 'A') classA++;
        else if (item.paretoClass === 'B') classB++;
        else classC++;

        await tx
          .update(medicines)
          .set({ paretoClass: item.paretoClass })
          .where(eq(medicines.id, item.medicineId));
      }
    });

    const summary = { classA, classB, classC };

    return {
      message: `Kalkulasi ulang klasifikasi Pareto ABC berhasil diselesaikan untuk ${items.length} obat aktif. Hasil pembaruan database mencatat ${classA} obat dalam Kelas A, ${classB} obat dalam Kelas B, dan ${classC} obat dalam Kelas C berdasarkan kontribusi omzet penjualan apotek.`,
      updatedCount: items.length,
      days,
      summary,
      items,
    };
  }
}

function asAmount(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function roundToTwoDecimals(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
