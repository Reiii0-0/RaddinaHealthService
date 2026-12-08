import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, ilike, or, sql, SQL } from 'drizzle-orm';
import {
  FefoItemPreviewDto,
  PaginatedResponse,
  SaleDetailDto,
  SaleSummaryDto,
} from '@shared/api-contracts';
import { createHash, randomUUID } from 'crypto';
import { toJakartaDateIso } from '../../common/timezone';
import { DRIZZLE_DB, DrizzleDB } from '../../db';
import {
  medicines,
  saleItemBatchAllocations,
  saleItems,
  salesTransactions,
  users,
} from '../../db/schema';
import { CheckoutSaleDto } from './dto/checkout-sale.dto';
import { PreviewFefoDto } from './dto/preview-fefo.dto';
import { FefoEngine, ResolvedMedicineCartItem } from './fefo.engine';

export interface ListSalesQuery {
  page?: number;
  limit?: number;
  search?: string;
}

export type SalesDetailResponse = SaleDetailDto;

@Injectable()
export class SalesService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleDB,
    private readonly fefoEngine: FefoEngine,
  ) {}

  /**
   * Menghitung pratinjau alokasi FEFO untuk seluruh item keranjang tanpa mengubah basis data.
   */
  async previewFefo(dto: PreviewFefoDto): Promise<FefoItemPreviewDto[]> {
    const results: FefoItemPreviewDto[] = [];
    const reservedByBatch = new Map<string, number>();
    for (const item of dto.items) {
      const preview = await this.fefoEngine.previewAllocationForItem(
        this.db,
        item,
        dto.pricingTier,
        reservedByBatch,
      );
      results.push(preview);
    }
    return results;
  }

  /**
   * Memproses checkout transaksi kasir secara atomik di dalam database transaction.
   * Mengunci batch terkait, memotong stok secara FEFO, mencatat struk, item, dan kartu stok.
   */
  async checkout(
    dto: CheckoutSaleDto,
    cashierId: string,
    redactCost = false,
  ): Promise<SalesDetailResponse> {
    const rawKey = dto.idempotencyKey?.trim();
    if (rawKey !== undefined && (!rawKey || rawKey.length > 128)) {
      throw new BadRequestException('Checkout gagal. Kunci transaksi harus berisi 1 sampai 128 karakter. Buat percobaan pembayaran baru.');
    }
    const idempotencyKey = rawKey ? `${cashierId}:${rawKey}` : null;
    const requestHash = idempotencyKey ? createHash('sha256').update(JSON.stringify({
      pricingTier: dto.pricingTier,
      customerName: dto.customerName?.trim() || null,
      paymentMethod: dto.paymentMethod,
      amountPaid: dto.amountPaid,
      expectedTotal: dto.expectedTotal ?? null,
      items: dto.items.map((item) => ({ medicineId: item.medicineId, uomUnitName: item.uomUnitName.trim(), qtyInUom: item.qtyInUom, expectedMultiplierToBase: item.expectedMultiplierToBase ?? null, expectedUnitSellingPrice: item.expectedUnitSellingPrice ?? null })),
    })).digest('hex') : null;
    const saleId = await this.db.transaction(async (tx) => {
      if (idempotencyKey) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${idempotencyKey}, 0))`);
        const [previous] = await tx.select().from(salesTransactions).where(eq(salesTransactions.idempotencyKey, idempotencyKey)).limit(1);
        if (previous) {
          if (previous.requestHash !== requestHash) {
            throw new ConflictException('Pembayaran ditolak. Kunci transaksi telah dipakai dengan rincian pembayaran berbeda. Periksa riwayat transaksi sebelum memulai pembayaran baru.');
          }
          return previous.id;
        }
      }
      const medicineIds = [...new Set(dto.items.map((item) => item.medicineId))].sort();
      for (const medicineId of medicineIds) {
        await tx.select({ id: medicines.id }).from(medicines).where(eq(medicines.id, medicineId)).for('update');
      }
      // 1. Selesaikan dan validasi setiap item dalam keranjang
      const resolvedList: ResolvedMedicineCartItem[] = [];
      let totalAmount = 0;

      for (const item of dto.items) {
        const resolved = await this.fefoEngine.resolveCartItem(
          tx,
          item,
          dto.pricingTier,
        );
        if ((item.expectedMultiplierToBase !== undefined && item.expectedMultiplierToBase !== resolved.multiplierToBase) ||
            (item.expectedUnitSellingPrice !== undefined && item.expectedUnitSellingPrice !== resolved.unitSellingPrice)) {
          throw new ConflictException(`Pembayaran dibatalkan karena kemasan atau harga ${resolved.medicineName} berubah. Satuan ${resolved.uomUnitName} sekarang berisi ${resolved.multiplierToBase} ${resolved.baseUnit} dengan harga Rp${resolved.unitSellingPrice.toLocaleString('id-ID')}. Muat ulang pratinjau dan konfirmasikan pembayaran kembali.`);
        }
        resolvedList.push(resolved);
        totalAmount += resolved.subtotal;
        if (!Number.isSafeInteger(totalAmount)) {
          throw new BadRequestException('Checkout gagal. Total belanja melampaui batas angka aman. Pisahkan transaksi ke beberapa pembayaran.');
        }
      }
      if (dto.expectedTotal !== undefined && dto.expectedTotal !== totalAmount) {
        throw new ConflictException(`Pembayaran dibatalkan karena harga berubah. Total terbaru Rp${totalAmount.toLocaleString('id-ID')} berbeda dari konfirmasi Rp${dto.expectedTotal.toLocaleString('id-ID')}. Muat ulang pratinjau lalu konfirmasikan pembayaran kembali.`);
      }

      // 2. Validasi pembayaran kasir
      if (dto.amountPaid < totalAmount) {
        const shortage = totalAmount - dto.amountPaid;
        throw new BadRequestException(
          `Pembayaran transaksi penjualan gagal divalidasi. Jumlah uang yang diterima kasir (Rp ${dto.amountPaid.toLocaleString('id-ID')}) kurang dari total belanja (Rp ${totalAmount.toLocaleString('id-ID')}) dengan selisih kekurangan sebesar Rp ${shortage.toLocaleString('id-ID')}. Silakan terima nominal pembayaran yang mencukupi atau sama persis dengan total tagihan.`,
        );
      }

      const changeAmount = dto.amountPaid - totalAmount;

      // 3. Buat nomor struk unik: TRX-YYYYMMDD-XXXXXX (tanggal bisnis Asia/Jakarta)
      const datePart = toJakartaDateIso().replace(/-/g, '');
      const randomSuffix = randomUUID().replace(/-/g, '');
      const receiptNumber = `TRX-${datePart}-${randomSuffix}`;

      // 4. Simpan header transaksi penjualan
      const [insertedSale] = await tx
        .insert(salesTransactions)
        .values({
          receiptNumber,
          idempotencyKey,
          requestHash,
          cashierId,
          pricingTier: dto.pricingTier,
          customerName: dto.customerName?.trim() || null,
          paymentMethod: dto.paymentMethod,
          totalAmount,
          amountPaid: dto.amountPaid,
          changeAmount,
        })
        .returning();

      // 5. Simpan item transaksi dan jalankan alokasi stok FEFO terkunci
      for (const resolved of resolvedList) {
        const [insertedSaleItem] = await tx
          .insert(saleItems)
          .values({
            saleId: insertedSale.id,
            medicineId: resolved.medicineId,
            uomUnitName: resolved.uomUnitName,
            qtyInUom: resolved.qtyInUom,
            multiplierToBase: resolved.multiplierToBase,
            totalBaseQty: resolved.requiredBaseQty,
            unitSellingPrice: resolved.unitSellingPrice,
            subtotal: resolved.subtotal,
          })
          .returning();

        // Eksekusi mutasi FEFO terkunci (SELECT ... FOR UPDATE)
        await this.fefoEngine.executeAllocationWithLock(
          tx,
          resolved,
          insertedSaleItem.id,
          cashierId,
          receiptNumber,
        );
      }

      return insertedSale.id;
    });

    return this.findOne(saleId, redactCost ? cashierId : undefined);
  }

  /**
   * Mengambil riwayat seluruh transaksi penjualan dengan pagination dan pencarian.
   */
  async findAll(query: ListSalesQuery, cashierId?: string): Promise<PaginatedResponse<SaleSummaryDto>> {
    const rawPage = Number(query.page ?? 1);
    const rawLimit = Number(query.limit ?? 20);
    const page =
      Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const limit =
      Number.isFinite(rawLimit) && rawLimit >= 1
        ? Math.min(Math.floor(rawLimit), 100)
        : 20;
    const offset = (page - 1) * limit;

    const conditions: Array<SQL | undefined> = [];
    if (cashierId) conditions.push(eq(salesTransactions.cashierId, cashierId));
    if (query.search && query.search.trim().length > 0) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(
          ilike(salesTransactions.receiptNumber, pattern),
          ilike(salesTransactions.customerName, pattern),
        ),
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const totalRows = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(salesTransactions)
      .where(whereClause);

    const totalItems = totalRows[0]?.total ?? 0;
    const totalPages = Math.ceil(totalItems / limit);

    const rows = await this.db
      .select({
        sale: salesTransactions,
        cashierFullName: users.fullName,
      })
      .from(salesTransactions)
      .innerJoin(users, eq(salesTransactions.cashierId, users.id))
      .where(whereClause)
      .orderBy(desc(salesTransactions.createdAt))
      .limit(limit)
      .offset(offset);

    const items = rows.map(({ sale, cashierFullName }) => ({
      id: sale.id,
      receiptNumber: sale.receiptNumber,
      cashierId: sale.cashierId,
      cashierName: cashierFullName,
      pricingTier: sale.pricingTier,
      customerName: sale.customerName,
      paymentMethod: sale.paymentMethod,
      totalAmount: sale.totalAmount,
      amountPaid: sale.amountPaid,
      changeAmount: sale.changeAmount,
      createdAt: sale.createdAt.toISOString(),
    }));

    return {
      items,
      meta: {
        page,
        limit,
        totalItems,
        totalPages,
      },
    };
  }

  /**
   * Mengambil rincian 1 transaksi penjualan beserta daftar item dan pemotongan batch FEFO.
   */
  async findOne(id: string, cashierId?: string): Promise<SalesDetailResponse> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new NotFoundException('Transaksi tidak ditemukan. ID transaksi tidak sah. Pilih transaksi dari riwayat penjualan.');
    }
    const saleRows = await this.db
      .select({
        sale: salesTransactions,
        cashierFullName: users.fullName,
      })
      .from(salesTransactions)
      .innerJoin(users, eq(salesTransactions.cashierId, users.id))
      .where(and(eq(salesTransactions.id, id), cashierId ? eq(salesTransactions.cashierId, cashierId) : undefined))
      .limit(1);

    if (saleRows.length === 0) {
      throw new NotFoundException(
        `Pencarian transaksi kasir gagal. Transaksi dengan nomor ID ${id} tidak ditemukan pada catatan sistem. Silakan periksa kembali daftar riwayat penjualan kasir.`,
      );
    }

    const { sale, cashierFullName } = saleRows[0];

    // Ambil item transaksi
    const itemRows = await this.db
      .select({
        item: saleItems,
        medicineName: medicines.name,
        medicineSku: medicines.sku,
        baseUnit: medicines.baseUnit,
      })
      .from(saleItems)
      .innerJoin(medicines, eq(saleItems.medicineId, medicines.id))
      .where(eq(saleItems.saleId, sale.id));

    const itemsWithAllocations: SalesDetailResponse['items'] = [];

    for (const { item, medicineName, medicineSku, baseUnit } of itemRows) {
      const allocations = await this.db
        .select()
        .from(saleItemBatchAllocations)
        .where(eq(saleItemBatchAllocations.saleItemId, item.id));

      itemsWithAllocations.push({
        id: item.id,
        medicineId: item.medicineId,
        medicineName,
        medicineSku,
        baseUnit,
        uomUnitName: item.uomUnitName,
        qtyInUom: item.qtyInUom,
        multiplierToBase: item.multiplierToBase,
        totalBaseQty: item.totalBaseQty,
        unitSellingPrice: item.unitSellingPrice,
        subtotal: item.subtotal,
        batchAllocations: allocations.map((a) => ({
          id: a.id,
          batchId: a.batchId,
          batchNumber: a.batchNumberSnapshot,
          expiryDate: a.expiryDateSnapshot,
          allocatedBaseQty: a.allocatedBaseQty,
          ...(cashierId ? {} : { unitCostPrice: Number(a.unitCostPriceSnapshot).toFixed(4) }),
        })),
      });
    }

    return {
      id: sale.id,
      receiptNumber: sale.receiptNumber,
      cashierId: sale.cashierId,
      cashierName: cashierFullName,
      pricingTier: sale.pricingTier,
      customerName: sale.customerName,
      paymentMethod: sale.paymentMethod,
      totalAmount: sale.totalAmount,
      amountPaid: sale.amountPaid,
      changeAmount: sale.changeAmount,
      createdAt: sale.createdAt.toISOString(),
      items: itemsWithAllocations,
    };
  }
}
