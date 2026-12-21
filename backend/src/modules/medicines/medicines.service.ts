import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  ne,
  or,
  sql,
  SQL,
} from 'drizzle-orm';
import * as fs from 'fs';
import { extname, join } from 'node:path';
import {
  BatchExpiryStatus,
  BatchStockItemDto,
  DrugClassification,
  MedicineSummaryDto,
  MedicineUomDto,
  PaginatedResponse,
  ParetoClass,
} from '@shared/api-contracts';
import { SQL_JAKARTA_TODAY } from '../../common/timezone';
import { DRIZZLE_DB, DrizzleDB } from '../../db';
import { outletContext } from '../../db/outlet-context';
import { outletMedicinePhotos } from '../../common/pipes/file-signature-validation.pipe';
import {
  categories,
  medicineBatches,
  medicines,
  medicineUomConversions,
  marketplacePurchaseRequestRequirements,
  pbfInvoiceItems,
  purchaseOrderItems,
  saleItems,
  stockCards,
  suppliers,
  supplierOfferVersions,
  supplierProducts,
} from '../../db/operational.schema';
import { CreateMedicineDto, UomConversionItemDto } from './dto/create-medicine.dto';
import { UpdateMedicineDto } from './dto/update-medicine.dto';

import { medicineKfaLinks } from '../../db/medicine-kfa.schema';
import { KfaService } from '../kfa/kfa.service';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ListMedicinesQuery {
  search?: string;
  activeIngredient?: string;
  categoryId?: string;
  classification?: string;
  paretoClass?: string;
  isActive?: string;
  stockStatus?: string;
  page?: number;
  limit?: number;
}

export interface MedicineDetailDto extends MedicineSummaryDto {
  batches: BatchStockItemDto[];
  createdAt: string;
  updatedAt: string;
}

export interface DeleteMedicineResponseDto {
  id: string;
  deleted: boolean;
  mode: 'SOFT_DEACTIVATE' | 'HARD_DELETE';
  isActive: boolean;
}

@Injectable()
export class MedicinesService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleDB,
    private readonly kfa: KfaService,
  ) {}

  private assertValidUuidOrNotFound(id: string, entityLabel = 'Obat'): void {
    if (!id || !UUID_REGEX.test(id)) {
      throw new NotFoundException(
        `Pencarian ${entityLabel.toLowerCase()} gagal dilakukan. Identitas "${id}" bukan format UUID yang sah atau tidak terdaftar di basis data. Silakan pilih data ${entityLabel.toLowerCase()} dari daftar katalog yang aktif.`,
      );
    }
  }

  private computeExpiryStatus(daysUntilExpiry: number): BatchExpiryStatus {
    if (daysUntilExpiry <= 0) {
      return 'EXPIRED';
    }
    if (daysUntilExpiry <= 90) {
      return 'NEAR_EXPIRY';
    }
    return 'ACTIVE';
  }

  private validateUomConversions(
    uoms: UomConversionItemDto[],
    baseUnit: string,
  ): void {
    if (!Array.isArray(uoms) || uoms.length === 0) {
      throw new BadRequestException(
        'Validasi konversi satuan kemasan (UOM) gagal. Daftar uomConversions kosong (0 satuan). Silakan tambahkan minimal 1 satuan dasar dengan faktor konversi multiplierToBase bernilai 1.',
      );
    }

    const hasBaseMultiplier = uoms.some(
      (u) => u.multiplierToBase === 1 && u.unitName.trim().toLowerCase() === baseUnit.toLowerCase(),
    );
    if (!hasBaseMultiplier) {
      throw new BadRequestException(
        `Validasi konversi satuan kemasan (UOM) gagal. Tidak ditemukan satuan dasar "${baseUnit}" dengan nilai multiplierToBase = 1 dari ${uoms.length} satuan yang dikirim. Silakan pastikan minimal ada 1 baris satuan dengan multiplierToBase bernilai 1.`,
      );
    }

    const seenUnits = new Set<string>();
    for (const uom of uoms) {
      const normalizedUnit = uom.unitName.trim().toLowerCase();
      if (!normalizedUnit) {
        throw new BadRequestException(
          'Validasi konversi satuan kemasan (UOM) gagal. Terdapat baris satuan dengan nama kosong (0 karakter). Silakan isi nama satuan seperti Tablet, Strip, atau Box.',
        );
      }
      if (seenUnits.has(normalizedUnit)) {
        throw new BadRequestException(
          `Validasi konversi satuan kemasan (UOM) gagal. Satuan "${uom.unitName.trim()}" tercatat ganda di dalam daftar konversi obat yang sama. Silakan hapus duplikasi nama satuan tersebut.`,
        );
      }
      seenUnits.add(normalizedUnit);
    }
  }

  async findAll(
    query: ListMedicinesQuery,
  ): Promise<PaginatedResponse<MedicineSummaryDto>> {
    const rawPage = Number(query.page ?? 1);
    const rawLimit = Number(query.limit ?? 20);
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const limit =
      Number.isFinite(rawLimit) && rawLimit >= 1
        ? Math.min(Math.floor(rawLimit), 100)
        : 20;
    const offset = (page - 1) * limit;

    const conditions: Array<SQL | undefined> = [];

    if (query.search && query.search.trim().length > 0) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(
          ilike(medicines.name, pattern),
          ilike(medicines.sku, pattern),
          ilike(medicines.activeIngredient, pattern),
        ),
      );
    }

    if (query.activeIngredient && query.activeIngredient.trim().length > 0) {
      const ingredientPattern = `%${query.activeIngredient.trim()}%`;
      conditions.push(ilike(medicines.activeIngredient, ingredientPattern));
    }

    if (query.categoryId && query.categoryId.trim().length > 0) {
      const catId = query.categoryId.trim();
      if (UUID_REGEX.test(catId)) {
        conditions.push(eq(medicines.categoryId, catId));
      } else {
        return {
          items: [],
          meta: {
            page,
            limit,
            totalItems: 0,
            totalPages: 0,
          },
        };
      }
    }

    if (
      query.classification &&
      [
        'BEBAS',
        'BEBAS_TERBATAS',
        'KERAS',
        'PSIKOTROPIKA',
        'NARKOTIKA',
      ].includes(query.classification.trim().toUpperCase())
    ) {
      conditions.push(
        eq(
          medicines.classification,
          query.classification.trim().toUpperCase() as DrugClassification,
        ),
      );
    }

    if (
      query.paretoClass &&
      ['A', 'B', 'C'].includes(query.paretoClass.trim().toUpperCase())
    ) {
      conditions.push(
        eq(
          medicines.paretoClass,
          query.paretoClass.trim().toUpperCase() as ParetoClass,
        ),
      );
    }

    if (query.isActive === 'true') {
      conditions.push(eq(medicines.isActive, true));
    } else if (query.isActive === 'false') {
      conditions.push(eq(medicines.isActive, false));
    }

    const activeStock = sql`(SELECT coalesce(sum(mb.current_stock), 0) FROM medicine_batches mb WHERE mb.medicine_id = ${medicines.id} AND mb.expiry_date > ${SQL_JAKARTA_TODAY})`;
    const stockStatus = query.stockStatus?.trim().toUpperCase();
    if (stockStatus === 'LOW' || stockStatus === 'LOW_STOCK') {
      conditions.push(sql`${activeStock} > 0 AND ${activeStock} <= ${medicines.minStockBaseUnit}`);
    } else if (stockStatus === 'OUT' || stockStatus === 'EMPTY') {
      conditions.push(sql`${activeStock} = 0`);
    } else if (stockStatus === 'AVAILABLE') {
      conditions.push(sql`${activeStock} > 0`);
    } else if (stockStatus === 'NEAR_ED') {
      conditions.push(sql`EXISTS (SELECT 1 FROM medicine_batches mb WHERE mb.medicine_id = ${medicines.id} AND mb.current_stock > 0 AND mb.expiry_date > ${SQL_JAKARTA_TODAY} AND mb.expiry_date <= ${SQL_JAKARTA_TODAY} + 90)`);
    } else if (stockStatus && stockStatus !== 'ALL') {
      throw new BadRequestException('Filter stok gagal. Status stok tidak dikenal. Pilih ALL, LOW, EMPTY, AVAILABLE, atau NEAR_ED.');
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [{ totalCount }] = await this.db
      .select({ totalCount: count() })
      .from(medicines)
      .where(whereClause);

    const totalItems = Number(totalCount ?? 0);
    const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / limit);

    const kfaMode = this.kfa.mode();
    const rows = await this.db
      .select({
        medicine: medicines,
        categoryName: categories.name,
        kfaCode: medicineKfaLinks.code,
      })
      .from(medicines)
      .innerJoin(categories, eq(medicines.categoryId, categories.id))
      .leftJoin(medicineKfaLinks, and(eq(medicineKfaLinks.medicineId, medicines.id), eq(medicineKfaLinks.mode, kfaMode)))
      .where(whereClause)
      .orderBy(desc(medicines.isActive), asc(medicines.name))
      .limit(limit)
      .offset(offset);

    if (rows.length === 0) {
      return {
        items: [],
        meta: {
          page,
          limit,
          totalItems,
          totalPages,
        },
      };
    }

    const medicineIds = rows.map((r) => r.medicine.id);

    const uomRows = await this.db
      .select()
      .from(medicineUomConversions)
      .where(inArray(medicineUomConversions.medicineId, medicineIds))
      .orderBy(asc(medicineUomConversions.multiplierToBase));

    const batchRows = await this.db
      .select({
        id: medicineBatches.id,
        medicineId: medicineBatches.medicineId,
        currentStock: medicineBatches.currentStock,
        expiryDate: medicineBatches.expiryDate,
        daysUntilExpiry: sql<number>`(${medicineBatches.expiryDate}::date - ${SQL_JAKARTA_TODAY})::int`,
      })
      .from(medicineBatches)
      .where(inArray(medicineBatches.medicineId, medicineIds))
      .orderBy(
        asc(medicineBatches.expiryDate),
        asc(medicineBatches.createdAt),
      );

    const uomsByMedicine = new Map<string, MedicineUomDto[]>();
    for (const u of uomRows) {
      const list = uomsByMedicine.get(u.medicineId) ?? [];
      list.push({
        id: u.id,
        medicineId: u.medicineId,
        unitName: u.unitName,
        multiplierToBase: u.multiplierToBase,
        sellingPriceRegular: u.sellingPriceRegular,
        sellingPricePartner: u.sellingPricePartner,
        barcode: u.barcode ?? null,
      });
      uomsByMedicine.set(u.medicineId, list);
    }

    const activeStockByMedicine = new Map<string, number>();
    const earliestExpiryByMedicine = new Map<string, string>();

    for (const b of batchRows) {
      const days = Number(b.daysUntilExpiry);
      if (days > 0 && b.currentStock > 0) {
        const prevStock = activeStockByMedicine.get(b.medicineId) ?? 0;
        activeStockByMedicine.set(b.medicineId, prevStock + b.currentStock);
        if (!earliestExpiryByMedicine.has(b.medicineId)) {
          earliestExpiryByMedicine.set(b.medicineId, b.expiryDate);
        }
      }
    }

    const items: MedicineSummaryDto[] = rows.map(({ medicine, categoryName, kfaCode }) => ({
      kfaCode,
      kfaMode: kfaCode && kfaMode !== 'disabled' ? kfaMode : null,
      id: medicine.id,
      sku: medicine.sku,
      name: medicine.name,
      categoryId: medicine.categoryId,
      categoryName,
      activeIngredient: medicine.activeIngredient,
      baseUnit: medicine.baseUnit,
      classification: medicine.classification as DrugClassification,
      paretoClass: medicine.paretoClass as ParetoClass,
      minStockBaseUnit: medicine.minStockBaseUnit,
      totalActiveStockBaseUnit: activeStockByMedicine.get(medicine.id) ?? 0,
      earliestExpiryDate: earliestExpiryByMedicine.get(medicine.id) ?? null,
      imagePath: medicine.imagePath ?? null,
      isActive: medicine.isActive,
      uomConversions: uomsByMedicine.get(medicine.id) ?? [],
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

  async findOne(id: string, omitCost = false): Promise<MedicineDetailDto> {
    this.assertValidUuidOrNotFound(id, 'Obat');

    const kfaMode = this.kfa.mode();
    const [row] = await this.db
      .select({
        medicine: medicines,
        categoryName: categories.name,
        kfaCode: medicineKfaLinks.code,
      })
      .from(medicines)
      .innerJoin(categories, eq(medicines.categoryId, categories.id))
      .leftJoin(medicineKfaLinks, and(eq(medicineKfaLinks.medicineId, medicines.id), eq(medicineKfaLinks.mode, kfaMode)))
      .where(eq(medicines.id, id))
      .limit(1);

    if (!row) {
      throw new NotFoundException(
        `Pencarian detail obat gagal dilakukan. Obat dengan ID ${id} tidak ditemukan di basis data. Silakan segarkan halaman katalog untuk memuat daftar obat terbaru.`,
      );
    }

    const uomRows = await this.db
      .select()
      .from(medicineUomConversions)
      .where(eq(medicineUomConversions.medicineId, id))
      .orderBy(asc(medicineUomConversions.multiplierToBase));

    const batchRows = await this.db
      .select({
        batch: medicineBatches,
        supplierName: suppliers.name,
        daysUntilExpiry: sql<number>`(${medicineBatches.expiryDate}::date - ${SQL_JAKARTA_TODAY})::int`,
      })
      .from(medicineBatches)
      .innerJoin(suppliers, eq(medicineBatches.supplierId, suppliers.id))
      .where(eq(medicineBatches.medicineId, id))
      .orderBy(
        asc(medicineBatches.expiryDate),
        asc(medicineBatches.createdAt),
      );

    let totalActiveStockBaseUnit = 0;
    let earliestExpiryDate: string | null = null;

    const batches: BatchStockItemDto[] = batchRows.map(
      ({ batch, supplierName, daysUntilExpiry }) => {
        const days = Number(daysUntilExpiry);
        const expiryStatus = this.computeExpiryStatus(days);
        if (days > 0 && batch.currentStock > 0) {
          totalActiveStockBaseUnit += batch.currentStock;
          if (!earliestExpiryDate) {
            earliestExpiryDate = batch.expiryDate;
          }
        }
        return {
          id: batch.id,
          medicineId: batch.medicineId,
          medicineName: row.medicine.name,
          medicineSku: row.medicine.sku,
          baseUnit: row.medicine.baseUnit,
          supplierId: batch.supplierId,
          supplierName,
          batchNumber: batch.batchNumber,
          expiryDate: batch.expiryDate,
          daysUntilExpiry: days,
          expiryStatus,
          initialStock: batch.initialStock,
          currentStock: batch.currentStock,
          ...(omitCost ? {} : { costPricePerBaseUnit: Number(batch.costPricePerBaseUnit).toFixed(4) }),
        };
      },
    );

    const uomConversions: MedicineUomDto[] = uomRows.map((u) => ({
      id: u.id,
      medicineId: u.medicineId,
      unitName: u.unitName,
      multiplierToBase: u.multiplierToBase,
      sellingPriceRegular: u.sellingPriceRegular,
      sellingPricePartner: u.sellingPricePartner,
      barcode: u.barcode ?? null,
    }));

    return {
      id: row.medicine.id,
      sku: row.medicine.sku,
      kfaCode: row.kfaCode,
      kfaMode: row.kfaCode && kfaMode !== 'disabled' ? kfaMode : null,
      name: row.medicine.name,
      categoryId: row.medicine.categoryId,
      categoryName: row.categoryName,
      activeIngredient: row.medicine.activeIngredient,
      baseUnit: row.medicine.baseUnit,
      classification: row.medicine.classification as DrugClassification,
      paretoClass: row.medicine.paretoClass as ParetoClass,
      minStockBaseUnit: row.medicine.minStockBaseUnit,
      totalActiveStockBaseUnit,
      earliestExpiryDate,
      imagePath: row.medicine.imagePath ?? null,
      isActive: row.medicine.isActive,
      uomConversions,
      batches,
      createdAt: row.medicine.createdAt.toISOString(),
      updatedAt: row.medicine.updatedAt.toISOString(),
    };
  }

  async create(dto: CreateMedicineDto, actorId?: string): Promise<MedicineDetailDto> {
    const trimmedSku = dto.sku.trim();
    const trimmedName = dto.name.trim();
    const trimmedIngredient = dto.activeIngredient.trim();
    const trimmedBaseUnit = dto.baseUnit.trim();

    if (![trimmedSku, trimmedName, trimmedIngredient, trimmedBaseUnit].every(Boolean)) {
      throw new BadRequestException('Penyimpanan obat gagal. SKU, nama, zat aktif, atau satuan hanya berisi spasi. Isi keempat kolom tersebut.');
    }
    this.validateUomConversions(dto.uomConversions, trimmedBaseUnit);

    const [category] = await this.db
      .select()
      .from(categories)
      .where(eq(categories.id, dto.categoryId))
      .limit(1);

    if (!category) {
      throw new BadRequestException(
        `Penyimpanan obat baru gagal diproses. Kategori dengan ID ${dto.categoryId} tidak ditemukan di basis data. Silakan pilih kategori obat yang sah atau buat kategori baru terlebih dahulu.`,
      );
    }

    const [existingSku] = await this.db
      .select()
      .from(medicines)
      .where(ilike(medicines.sku, trimmedSku))
      .limit(1);

    if (existingSku) {
      throw new ConflictException(
        `Penyimpanan obat baru gagal karena kode SKU duplikat. Kode SKU "${trimmedSku}" sudah digunakan oleh obat "${existingSku.name}" (ID ${existingSku.id}). Silakan gunakan kode SKU unik yang berbeda.`,
      );
    }

    const match = dto.kfaCode ? await this.kfa.detail(dto.kfaCode) : null;
    const createdMedicineId = await this.db.transaction(async (tx) => {
      const [insertedMedicine] = await tx
        .insert(medicines)
        .values({
          sku: trimmedSku,
          name: trimmedName,
          categoryId: dto.categoryId,
          activeIngredient: trimmedIngredient,
          baseUnit: trimmedBaseUnit,
          classification: dto.classification,
          paretoClass: dto.paretoClass ?? 'C',
          minStockBaseUnit: dto.minStockBaseUnit,
        })
        .returning();

      const uomValues = dto.uomConversions.map((uom) => ({
        medicineId: insertedMedicine.id,
        unitName: uom.unitName.trim(),
        multiplierToBase: uom.multiplierToBase,
        sellingPriceRegular: uom.sellingPriceRegular,
        sellingPricePartner: uom.sellingPricePartner,
        barcode: uom.barcode?.trim() || null,
      }));

      await tx.insert(medicineUomConversions).values(uomValues);

      if (match) {
        await tx.insert(medicineKfaLinks).values({
          medicineId: insertedMedicine.id, code: match.product.code, mode: match.mode, verifiedBy: actorId,
        });
      }

      return insertedMedicine.id;
    });

    return this.findOne(createdMedicineId);
  }

  async update(id: string, dto: UpdateMedicineDto, actorId?: string): Promise<MedicineDetailDto> {
    this.assertValidUuidOrNotFound(id, 'Obat');
    const match = dto.kfaCode ? await this.kfa.detail(dto.kfaCode) : null;
    await this.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(medicines)
        .where(eq(medicines.id, id)).for('update');
      if (!existing) {
        throw new NotFoundException('Pembaruan obat gagal. Obat tidak ditemukan. Segarkan katalog dan pilih obat yang tersedia.');
      }
      for (const value of [dto.sku, dto.name, dto.activeIngredient, dto.baseUnit]) {
        if (value !== undefined && !value.trim()) {
          throw new BadRequestException('Pembaruan obat gagal. Kolom wajib hanya berisi spasi. Isi SKU, nama, zat aktif, dan satuan dasar dengan teks.');
        }
      }
      const targetBaseUnit = dto.baseUnit?.trim() ?? existing.baseUnit;
      if (targetBaseUnit !== existing.baseUnit) {
        const references = await tx.select({
          hasHistory: sql<boolean>`exists (select 1 from medicine_batches where medicine_id = ${id}) or exists (select 1 from stock_cards where medicine_id = ${id}) or exists (select 1 from pbf_invoice_items where medicine_id = ${id}) or exists (select 1 from sale_items where medicine_id = ${id}) or exists (select 1 from purchase_order_items where medicine_id = ${id})`,
        }).from(medicines).where(eq(medicines.id, id)).limit(1);
        if (references[0]?.hasHistory) {
          throw new ConflictException(`Satuan dasar tidak dapat diubah dari ${existing.baseUnit} menjadi ${targetBaseUnit}. Obat sudah memiliki stok atau riwayat transaksi. Pertahankan satuan dasar dan tambahkan konversi kemasan, atau buat obat baru.`);
        }
        const currentUoms = dto.uomConversions ?? await tx.select().from(medicineUomConversions).where(eq(medicineUomConversions.medicineId, id));
        this.validateUomConversions(currentUoms, targetBaseUnit);
      }
      if (dto.uomConversions !== undefined) {
        this.validateUomConversions(dto.uomConversions, targetBaseUnit);
      }
      if (dto.categoryId !== undefined) {
        const [category] = await tx.select().from(categories).where(eq(categories.id, dto.categoryId)).limit(1);
        if (!category) {
          throw new BadRequestException('Pembaruan obat gagal. Kategori tidak terdaftar. Pilih kategori yang tersedia.');
        }
      }
      if (dto.sku !== undefined) {
        const [duplicate] = await tx.select({ id: medicines.id }).from(medicines)
          .where(and(ilike(medicines.sku, dto.sku.trim()), ne(medicines.id, id))).limit(1);
        if (duplicate) {
          throw new ConflictException('Pembaruan obat gagal. SKU telah dipakai obat lain. Gunakan SKU berbeda.');
        }
      }
      await tx.update(medicines).set({
        sku: dto.sku?.trim() ?? existing.sku,
        name: dto.name?.trim() ?? existing.name,
        categoryId: dto.categoryId ?? existing.categoryId,
        activeIngredient: dto.activeIngredient?.trim() ?? existing.activeIngredient,
        baseUnit: targetBaseUnit,
        classification: dto.classification ?? existing.classification,
        paretoClass: dto.paretoClass ?? existing.paretoClass,
        minStockBaseUnit: dto.minStockBaseUnit ?? existing.minStockBaseUnit,
        isActive: dto.isActive ?? existing.isActive,
        updatedAt: new Date(),
      }).where(eq(medicines.id, id));
      if (match) {
        const values = { code: match.product.code, mode: match.mode, verifiedAt: new Date(), verifiedBy: actorId };
        await tx.insert(medicineKfaLinks).values({ medicineId: id, ...values })
          .onConflictDoUpdate({ target: [medicineKfaLinks.medicineId, medicineKfaLinks.mode], set: values });
      } else if (dto.kfaCode === null) {
        await tx.delete(medicineKfaLinks).where(and(eq(medicineKfaLinks.medicineId, id), eq(medicineKfaLinks.mode, this.kfa.mode())));
      }

      if (dto.uomConversions !== undefined) {
        await tx.delete(medicineUomConversions).where(eq(medicineUomConversions.medicineId, id));
        await tx.insert(medicineUomConversions).values(dto.uomConversions.map((uom) => ({
          medicineId: id,
          unitName: uom.unitName.trim(),
          multiplierToBase: uom.multiplierToBase,
          sellingPriceRegular: uom.sellingPriceRegular,
          sellingPricePartner: uom.sellingPricePartner,
          barcode: uom.barcode?.trim() || null,
        })));
      }
    });
    return this.findOne(id);
  }

  async remove(id: string): Promise<DeleteMedicineResponseDto> {
    this.assertValidUuidOrNotFound(id, 'Obat');

    const [existing] = await this.db
      .select()
      .from(medicines)
      .where(eq(medicines.id, id))
      .limit(1);

    if (!existing) {
      throw new NotFoundException(
        `Penghapusan obat gagal dilakukan. Obat dengan ID ${id} tidak ditemukan di basis data. Silakan segarkan daftar katalog obat Anda.`,
      );
    }

    const [[batchCount], [invoiceItemCount], [stockCardCount], [saleItemCount], [poItemCount], [supplierProductCount], [offerVersionCount], [requirementCount]] =
      await Promise.all([
        this.db
          .select({ cnt: count() })
          .from(medicineBatches)
          .where(eq(medicineBatches.medicineId, id)),
        this.db
          .select({ cnt: count() })
          .from(pbfInvoiceItems)
          .where(eq(pbfInvoiceItems.medicineId, id)),
        this.db
          .select({ cnt: count() })
          .from(stockCards)
          .where(eq(stockCards.medicineId, id)),
        this.db
          .select({ cnt: count() })
          .from(saleItems)
          .where(eq(saleItems.medicineId, id)),
        this.db
          .select({ cnt: count() })
          .from(purchaseOrderItems)
          .where(eq(purchaseOrderItems.medicineId, id)),
        this.db.select({ cnt: count() }).from(supplierProducts).where(eq(supplierProducts.medicineId, id)),
        this.db.select({ cnt: count() }).from(supplierOfferVersions).where(eq(supplierOfferVersions.medicineId, id)),
        this.db.select({ cnt: count() }).from(marketplacePurchaseRequestRequirements)
          .where(eq(marketplacePurchaseRequestRequirements.medicineId, id)),
      ]);

    const totalReferences =
      Number(batchCount?.cnt ?? 0) +
      Number(invoiceItemCount?.cnt ?? 0) +
      Number(stockCardCount?.cnt ?? 0) +
      Number(saleItemCount?.cnt ?? 0) +
      Number(poItemCount?.cnt ?? 0) +
      Number(supplierProductCount?.cnt ?? 0) +
      Number(offerVersionCount?.cnt ?? 0) +
      Number(requirementCount?.cnt ?? 0);

    if (totalReferences > 0) {
      await this.db
        .update(medicines)
        .set({
          isActive: false,
          updatedAt: new Date(),
        })
        .where(eq(medicines.id, id));

      return {
        id,
        deleted: true,
        mode: 'SOFT_DEACTIVATE',
        isActive: false,
      };
    }

    await this.db.delete(medicines).where(eq(medicines.id, id));

    return {
      id,
      deleted: true,
      mode: 'HARD_DELETE',
      isActive: false,
    };
  }

  async uploadImage(
    id: string,
    file: Express.Multer.File,
  ): Promise<MedicineDetailDto> {
    if (!id || !UUID_REGEX.test(id)) {
      if (file?.path && fs.existsSync(file.path)) {
        try {
          fs.unlinkSync(file.path);
        } catch {
          // Ignore cleanup error
        }
      }
      throw new NotFoundException(
        `Pengunggahan foto kemasan obat gagal. Identitas obat "${id}" bukan format UUID yang sah. Silakan pilih obat yang terdaftar di katalog.`,
      );
    }

    const [existing] = await this.db
      .select()
      .from(medicines)
      .where(eq(medicines.id, id))
      .limit(1);

    if (!existing) {
      if (file?.path && fs.existsSync(file.path)) {
        try {
          fs.unlinkSync(file.path);
        } catch {
          // Ignore cleanup error
        }
      }
      throw new NotFoundException(
        `Pengunggahan foto kemasan obat gagal. Obat dengan ID ${id} tidak ditemukan di basis data. Silakan pilih obat yang terdaftar sebelum mengunggah foto.`,
      );
    }

    const imagePath = outletContext.getStore()
      ? `/api/v1/medicines/${id}/image/${file.filename}`
      : `/uploads/medicines/${file.filename}`;

    await this.db
      .update(medicines)
      .set({
        imagePath,
        updatedAt: new Date(),
      })
      .where(eq(medicines.id, id));

    return this.findOne(id);
  }

  async privateImage(id: string, fileName: string) {
    const outletId = outletContext.getStore();
    if (!outletId || !/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(fileName)) throw new NotFoundException('Foto obat tidak ditemukan.');
    const [medicine] = await this.db.select({ imagePath: medicines.imagePath }).from(medicines).where(eq(medicines.id, id));
    if (medicine?.imagePath !== `/api/v1/medicines/${id}/image/${fileName}`) throw new NotFoundException('Foto obat tidak ditemukan.');
    const path = join(outletMedicinePhotos(outletId), fileName);
    try {
      await fs.promises.access(path, fs.constants.R_OK);
    } catch {
      throw new NotFoundException('Berkas foto obat belum tersedia.');
    }
    const extension = extname(fileName);
    const contentType = extension === '.jpg' ? 'image/jpeg' : extension === '.png' ? 'image/png' : 'image/webp';
    return { path, contentType };
  }
}
