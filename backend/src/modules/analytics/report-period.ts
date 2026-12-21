import { BadRequestException } from '@nestjs/common';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { addJakartaDaysIso, toJakartaDateIso } from '../../common/timezone';
import type { DrizzleDB } from '../../db';
import { saleItemBatchAllocations, saleItems, salesTransactions } from '../../db/schema';

export function reportPeriod(dateFrom?: string, dateTo?: string) {
  const start = dateFrom ?? addJakartaDaysIso(-29);
  const end = dateTo ?? toJakartaDateIso();
  validateDate(start, 'dateFrom');
  validateDate(end, 'dateTo');
  if (start > end) {
    throw new BadRequestException('Rentang laporan keuangan tidak valid. Tanggal awal harus sama dengan atau sebelum tanggal akhir.');
  }
  const days = Math.floor((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
  if (days > 366) {
    throw new BadRequestException('Rentang laporan keuangan maksimal 366 hari. Pilih periode yang lebih pendek.');
  }
  return { dateFrom: start, dateTo: end, timeZone: 'Asia/Jakarta' as const };
}

function validateDate(value: string, field: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    throw new BadRequestException(`Filter laporan keuangan gagal. ${field} harus berupa tanggal YYYY-MM-DD yang sah.`);
  }
}

export function financialSalesLines(database: Pick<DrizzleDB, 'select'>, dateFrom: string, dateTo: string) {
  const fromInstant = sql`(${dateFrom}::timestamp AT TIME ZONE 'Asia/Jakarta')`;
  const untilInstant = sql`((${dateTo}::date + 1)::timestamp AT TIME ZONE 'Asia/Jakarta')`;
  const saleDateConditions = and(
    gte(salesTransactions.createdAt, fromInstant),
    lt(salesTransactions.createdAt, untilInstant),
  );

  // Round each sale item's batch-allocated cost to whole Rupiah before aggregating.
  // The allocation snapshot preserves the purchase cost that applied at the sale time.
  const allocationCosts = database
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

  const lines = database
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

  return { lines, saleDateConditions };
}
