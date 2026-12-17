import {
  pgTable,
  pgEnum,
  uuid,
  varchar,
  text,
  integer,
  bigint,
  bigserial,
  numeric,
  boolean,
  date,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
  check,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';

// ============================================================================
// 1. POSTGRESQL ENUMS
// ============================================================================

export const userRoleEnum = pgEnum('user_role', [
  'OWNER',
  'PHARMACIST',
  'CASHIER',
]);

export const drugClassEnum = pgEnum('drug_class', [
  'BEBAS',
  'BEBAS_TERBATAS',
  'KERAS',
  'PSIKOTROPIKA',
  'NARKOTIKA',
]);

export const paretoClassEnum = pgEnum('pareto_class', ['A', 'B', 'C']);

export const paymentStatusEnum = pgEnum('payment_status', ['UNPAID', 'PAID']);

export const stockMovementTypeEnum = pgEnum('stock_movement_type', [
  'IN_INVOICE',
  'OUT_SALE',
  'ADJUSTMENT',
]);

export const pricingTierEnum = pgEnum('pricing_tier', ['REGULAR', 'PARTNER']);

export const paymentMethodEnum = pgEnum('payment_method', [
  'CASH',
  'QRIS',
  'DEBIT',
]);

export const expenseCategoryEnum = pgEnum('expense_category', [
  'RENT',
  'UTILITIES',
  'SALARY',
  'SUPPLIES',
  'TRANSPORT',
  'MAINTENANCE',
  'TAX',
  'OTHER',
]);

export const poStatusEnum = pgEnum('po_status', [
  'ISSUED',
  'SENT_EMAIL',
  'RECEIVED',
]);

export interface MarketplacePurchaseReviewSnapshot {
  requestId: string | null;
  origin: 'DEFEKTA' | 'MARKETPLACE';
  requirements: Array<{
    medicineId: string;
    medicineName: string;
    medicineSku: string;
    baseUnit: string;
    requestedBaseQty: number;
  }>;
  selections: Array<{
    offerVersionId: string;
    supplierId: string;
    supplierName: string;
    medicineId: string;
    medicineName: string;
    medicineSku: string;
    baseUnit: string;
    packageLabel: string;
    unitsPerPack: number;
    quantityPacks: number;
    orderedBaseQty: number;
    pricePerPack: number;
    subtotal: number;
    validUntil: string;
  }>;
  subtotal: number;
}

// ============================================================================
// 2. DOMAIN TABLES (US-01: AUTH, RBAC, & SIPA)
// ============================================================================

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  fullName: varchar('full_name', { length: 255 }).notNull(),
  bio: varchar('bio', { length: 500 }),
  role: userRoleEnum('role').notNull().default('CASHIER'),
  noSipa: varchar('no_sipa', { length: 100 }),
  sipaExpiryDate: date('sipa_expiry_date'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const refreshTokens = pgTable('refresh_tokens', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: varchar('token_hash', { length: 255 }).notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ============================================================================
// 3. DOMAIN TABLES (US-02: MASTER OBAT, KATEGORI, MULTI-UOM, & DUAL-PRICING)
// ============================================================================

export const categories = pgTable('categories', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: varchar('name', { length: 120 }).notNull().unique(),
  description: text('description'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const medicines = pgTable(
  'medicines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sku: varchar('sku', { length: 64 }).notNull().unique(),
    name: varchar('name', { length: 255 }).notNull(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    activeIngredient: varchar('active_ingredient', { length: 255 }).notNull(),
    baseUnit: varchar('base_unit', { length: 32 }).notNull(),
    classification: drugClassEnum('classification').notNull().default('BEBAS'),
    paretoClass: paretoClassEnum('pareto_class').notNull().default('C'),
    minStockBaseUnit: integer('min_stock_base_unit').notNull().default(0),
    imagePath: text('image_path'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('idx_medicines_active_ingredient').on(table.activeIngredient),
    index('idx_medicines_name').on(table.name),
    check('chk_medicines_min_stock_nonneg', sql`${table.minStockBaseUnit} >= 0`),
  ],
);

export const medicineUomConversions = pgTable(
  'medicine_uom_conversions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    medicineId: uuid('medicine_id')
      .notNull()
      .references(() => medicines.id, { onDelete: 'cascade' }),
    unitName: varchar('unit_name', { length: 32 }).notNull(),
    multiplierToBase: integer('multiplier_to_base').notNull(),
    sellingPriceRegular: integer('selling_price_regular').notNull(),
    sellingPricePartner: integer('selling_price_partner').notNull(),
    barcode: varchar('barcode', { length: 64 }),
  },
  (table) => [
    uniqueIndex('uq_medicine_uom_unit').on(table.medicineId, table.unitName),
    check('chk_uom_multiplier_positive', sql`${table.multiplierToBase} >= 1`),
    check(
      'chk_uom_price_regular_nonneg',
      sql`${table.sellingPriceRegular} >= 0`,
    ),
    check(
      'chk_uom_price_partner_nonneg',
      sql`${table.sellingPricePartner} >= 0`,
    ),
  ],
);

// ============================================================================
// 4. DOMAIN TABLES (US-03: SUPPLIERS, PBF INVOICES, BATCHES, & STOCK CARDS)
// ============================================================================

export const suppliers = pgTable('suppliers', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: varchar('code', { length: 32 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  email: varchar('email', { length: 255 }).notNull(),
  phone: varchar('phone', { length: 50 }).notNull(),
  izinPbfNo: varchar('izin_pbf_no', { length: 100 }).notNull(),
  address: text('address').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export interface MarketplaceOfferMappingSnapshot {
  supplierProductId: string;
  supplierSku: string;
  packageLabel: string;
  unitsPerPack: number;
  observedAt: string;
  medicineId: string;
  medicineSku: string;
  medicineName: string;
  catalogUnitName: string;
  baseUnit: string;
  multiplierToBase: number;
  confirmedMappingRevision: number;
  confirmedByUserId: string;
  confirmedAt: string;
}

export const supplierProducts = pgTable(
  'supplier_products',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    supplierSku: varchar('supplier_sku', { length: 64 }).notNull(),
    packageLabel: varchar('package_label', { length: 32 }).notNull(),
    unitsPerPack: integer('units_per_pack').notNull(),
    observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
    medicineId: uuid('medicine_id')
      .notNull()
      .references(() => medicines.id, { onDelete: 'restrict' }),
    catalogUnitNameKey: varchar('catalog_unit_name_key', { length: 96 }).notNull(),
    baseUnit: varchar('base_unit', { length: 32 }).notNull(),
    multiplierToBase: integer('multiplier_to_base').notNull(),
    mappingRevision: integer('mapping_revision').notNull(),
    confirmedByUserId: uuid('confirmed_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_supplier_product_supplier_sku').on(
      table.supplierId,
      table.supplierSku,
    ),
    index('idx_supplier_products_medicine_id').on(table.medicineId),
    check('chk_supplier_product_units_positive', sql`${table.unitsPerPack} > 0`),
    check('chk_supplier_product_multiplier_positive', sql`${table.multiplierToBase} > 0`),
    check('chk_supplier_product_revision_positive', sql`${table.mappingRevision} > 0`),
    check('chk_supplier_product_text_nonempty', sql`
      length(trim(${table.supplierSku})) > 0 AND
      length(trim(${table.packageLabel})) > 0 AND
      length(trim(${table.catalogUnitNameKey})) > 0 AND
      length(trim(${table.baseUnit})) > 0
    `),
  ],
);

export const marketplaceOfferImports = pgTable(
  'marketplace_offer_imports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    uploadedByUserId: uuid('uploaded_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    fileName: varchar('file_name', { length: 255 }).notNull(),
    fileSha256: varchar('file_sha256', { length: 64 }).notNull(),
    fileSizeBytes: integer('file_size_bytes').notNull(),
    status: varchar('status', { length: 32 }).notNull().default('PREVIEW_READY'),
    totalRows: integer('total_rows').notNull(),
    validUnmappedRows: integer('valid_unmapped_rows').notNull(),
    invalidRows: integer('invalid_rows').notNull(),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_marketplace_offer_import_supplier_hash').on(
      table.supplierId,
      table.fileSha256,
    ),
    index('idx_marketplace_offer_import_uploaded_at').on(table.uploadedAt),
    check('chk_marketplace_offer_import_file_size', sql`${table.fileSizeBytes} > 0`),
    check(
      'chk_marketplace_offer_import_summary_nonneg',
      sql`${table.totalRows} >= 0 AND ${table.validUnmappedRows} >= 0 AND ${table.invalidRows} >= 0`,
    ),
  ],
);

export const marketplaceOfferImportRows = pgTable(
  'marketplace_offer_import_rows',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    importId: uuid('import_id')
      .notNull()
      .references(() => marketplaceOfferImports.id, { onDelete: 'cascade' }),
    sourceLine: integer('source_line').notNull(),
    status: varchar('status', { length: 32 }).notNull(),
    rawCells: jsonb('raw_cells').$type<Record<string, string | null>>().notNull(),
    values: jsonb('values').$type<Record<string, unknown> | null>(),
    issues: jsonb('issues').$type<Array<Record<string, unknown>>>().notNull(),
    mappingSnapshot: jsonb('mapping_snapshot')
      .$type<MarketplaceOfferMappingSnapshot | null>()
      .default(null),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_marketplace_offer_import_row_source_line').on(
      table.importId,
      table.sourceLine,
    ),
    index('idx_marketplace_offer_import_row_status').on(table.importId, table.status),
    check('chk_marketplace_offer_import_row_line', sql`${table.sourceLine} > 1`),
  ],
);

export interface MarketplaceOfferPublicationResult {
  publicationId: string;
  importId: string;
  publishedAt: string;
  published: Array<{
    rowId: string;
    offerVersionId: string;
    effectAtPublication: 'CURRENT' | 'HISTORY_ONLY';
  }>;
  excludedRowIds: string[];
}

export const supplierOfferPublications = pgTable(
  'supplier_offer_publications',
  {
    id: uuid('id').primaryKey(),
    importId: uuid('import_id')
      .notNull()
      .references(() => marketplaceOfferImports.id, { onDelete: 'restrict' }),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull(),
    requestHash: varchar('request_hash', { length: 64 }).notNull(),
    publishedByUserId: uuid('published_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    result: jsonb('result').$type<MarketplaceOfferPublicationResult>().notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_supplier_offer_publication_import_key').on(
      table.importId,
      table.idempotencyKey,
    ),
    index('idx_supplier_offer_publications_import_published').on(
      table.importId,
      table.publishedAt,
    ),
    check('chk_supplier_offer_publication_key_nonempty', sql`length(trim(${table.idempotencyKey})) > 0`),
  ],
);

export const supplierOfferVersions = pgTable(
  'supplier_offer_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    publicationId: uuid('publication_id')
      .notNull()
      .references(() => supplierOfferPublications.id, { onDelete: 'restrict' }),
    importId: uuid('import_id')
      .notNull()
      .references(() => marketplaceOfferImports.id, { onDelete: 'restrict' }),
    importRowId: uuid('import_row_id')
      .notNull()
      .references(() => marketplaceOfferImportRows.id, { onDelete: 'restrict' }),
    publicationOrder: bigserial('publication_order', { mode: 'number' }).notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    supplierProductId: uuid('supplier_product_id')
      .notNull()
      .references(() => supplierProducts.id, { onDelete: 'restrict' }),
    supplierSku: varchar('supplier_sku', { length: 64 }).notNull(),
    productName: varchar('product_name', { length: 255 }).notNull(),
    medicineId: uuid('medicine_id')
      .notNull()
      .references(() => medicines.id, { onDelete: 'restrict' }),
    medicineSku: varchar('medicine_sku', { length: 64 }).notNull(),
    medicineName: varchar('medicine_name', { length: 255 }).notNull(),
    packageLabel: varchar('package_label', { length: 32 }).notNull(),
    unitsPerPack: integer('units_per_pack').notNull(),
    pricePerPack: integer('price_per_pack').notNull(),
    minOrderPacks: integer('min_order_packs').notNull(),
    availablePacks: integer('available_packs'),
    observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
    validUntil: timestamp('valid_until', { withTimezone: true }).notNull(),
    estimatedDeliveryDays: integer('estimated_delivery_days'),
    catalogUnitName: varchar('catalog_unit_name', { length: 32 }).notNull(),
    baseUnit: varchar('base_unit', { length: 32 }).notNull(),
    multiplierToBase: integer('multiplier_to_base').notNull(),
    mappingRevision: integer('mapping_revision').notNull(),
    mappingConfirmedByUserId: uuid('mapping_confirmed_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    mappingConfirmedAt: timestamp('mapping_confirmed_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_supplier_offer_version_import_row').on(table.importRowId),
    uniqueIndex('uq_supplier_offer_version_publication_order').on(table.publicationOrder),
    index('idx_supplier_offer_versions_product_latest').on(
      table.supplierProductId,
      table.observedAt.desc(),
      table.publicationOrder.desc(),
    ),
    index('idx_supplier_offer_versions_medicine_product').on(
      table.medicineId,
      table.supplierProductId,
    ),
    check('chk_supplier_offer_version_units_positive', sql`${table.unitsPerPack} > 0`),
    check('chk_supplier_offer_version_price_nonneg', sql`${table.pricePerPack} >= 0`),
    check('chk_supplier_offer_version_min_order_positive', sql`${table.minOrderPacks} > 0`),
    check('chk_supplier_offer_version_available_nonneg', sql`${table.availablePacks} IS NULL OR ${table.availablePacks} >= 0`),
    check('chk_supplier_offer_version_validity', sql`${table.validUntil} > ${table.observedAt}`),
    check('chk_supplier_offer_version_delivery_nonneg', sql`${table.estimatedDeliveryDays} IS NULL OR ${table.estimatedDeliveryDays} >= 0`),
    check('chk_supplier_offer_version_mapping_positive', sql`${table.multiplierToBase} > 0 AND ${table.mappingRevision} > 0`),
    check('chk_supplier_offer_version_text_nonempty', sql`
      length(trim(${table.supplierSku})) > 0 AND
      length(trim(${table.productName})) > 0 AND
      length(trim(${table.packageLabel})) > 0 AND
      length(trim(${table.medicineSku})) > 0 AND
      length(trim(${table.medicineName})) > 0 AND
      length(trim(${table.catalogUnitName})) > 0 AND
      length(trim(${table.baseUnit})) > 0
    `),
  ],
);

export const medicineBatches = pgTable(
  'medicine_batches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    medicineId: uuid('medicine_id')
      .notNull()
      .references(() => medicines.id, { onDelete: 'restrict' }),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    batchNumber: varchar('batch_number', { length: 100 }).notNull(),
    expiryDate: date('expiry_date').notNull(),
    initialStock: integer('initial_stock').notNull(),
    currentStock: integer('current_stock').notNull(),
    costPricePerBaseUnit: numeric('cost_price_per_base_unit', {
      precision: 14,
      scale: 4,
    }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_medicine_batch_supplier').on(
      table.medicineId,
      table.batchNumber,
      table.supplierId,
    ),
    index('idx_batches_fefo').on(
      table.medicineId,
      table.expiryDate,
      table.createdAt,
    ),
    check('chk_batch_initial_stock_nonneg', sql`${table.initialStock} >= 0`),
    check('chk_batch_current_stock_nonneg', sql`${table.currentStock} >= 0`),
  ],
);

export const pbfInvoices = pgTable('pbf_invoices', {
  id: uuid('id').defaultRandom().primaryKey(),
  invoiceNumber: varchar('invoice_number', { length: 100 }).notNull().unique(),
  supplierId: uuid('supplier_id')
    .notNull()
    .references(() => suppliers.id, { onDelete: 'restrict' }),
  purchaseOrderId: uuid('purchase_order_id')
    .references(() => purchaseOrders.id, { onDelete: 'restrict' }),
  receivedByUserId: uuid('received_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  invoiceDate: date('invoice_date').notNull(),
  dueDate: date('due_date').notNull(),
  totalAmount: bigint('total_amount', { mode: 'number' }).notNull(),
  scanFilePath: text('scan_file_path'),
  paymentStatus: paymentStatusEnum('payment_status')
    .notNull()
    .default('UNPAID'),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const pbfInvoiceItems = pgTable('pbf_invoice_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  invoiceId: uuid('invoice_id')
    .notNull()
    .references(() => pbfInvoices.id, { onDelete: 'cascade' }),
  purchaseOrderItemId: uuid('purchase_order_item_id')
    .references(() => purchaseOrderItems.id, { onDelete: 'restrict' }),
  medicineId: uuid('medicine_id')
    .notNull()
    .references(() => medicines.id, { onDelete: 'restrict' }),
  batchId: uuid('batch_id')
    .notNull()
    .references(() => medicineBatches.id, { onDelete: 'restrict' }),
  batchNumber: varchar('batch_number', { length: 100 }).notNull(),
  expiryDate: date('expiry_date').notNull(),
  uomUnitName: varchar('uom_unit_name', { length: 32 }).notNull(),
  qtyInUom: integer('qty_in_uom').notNull(),
  multiplierToBase: integer('multiplier_to_base').notNull(),
  receivedBaseQty: integer('received_base_qty').notNull(),
  purchasePricePerUom: integer('purchase_price_per_uom').notNull(),
  costPricePerBaseUnit: numeric('cost_price_per_base_unit', {
    precision: 14,
    scale: 4,
  }).notNull(),
  lineTotal: bigint('line_total', { mode: 'number' }).notNull(),
});

export const stockCards = pgTable(
  'stock_cards',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    medicineId: uuid('medicine_id')
      .notNull()
      .references(() => medicines.id, { onDelete: 'restrict' }),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => medicineBatches.id, { onDelete: 'restrict' }),
    actorUserId: uuid('actor_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    movementType: stockMovementTypeEnum('movement_type').notNull(),
    referenceId: varchar('reference_id', { length: 100 }).notNull(),
    qtyChange: integer('qty_change').notNull(),
    balanceAfter: integer('balance_after').notNull(),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('idx_stock_cards_medicine_created').on(
      table.medicineId,
      table.createdAt,
    ),
    check('chk_stock_card_balance_nonneg', sql`${table.balanceAfter} >= 0`),
  ],
);

// ============================================================================
// 5. DOMAIN TABLES (US-04: POS SALES & ATOMIC FEFO ALLOCATIONS)
// ============================================================================

export const salesTransactions = pgTable('sales_transactions', {
  id: uuid('id').defaultRandom().primaryKey(),
  receiptNumber: varchar('receipt_number', { length: 64 }).notNull().unique(),
  idempotencyKey: varchar('idempotency_key', { length: 256 }).unique(),
  requestHash: varchar('request_hash', { length: 64 }),
  cashierId: uuid('cashier_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  pricingTier: pricingTierEnum('pricing_tier').notNull().default('REGULAR'),
  customerName: varchar('customer_name', { length: 255 }),
  paymentMethod: paymentMethodEnum('payment_method').notNull().default('CASH'),
  totalAmount: bigint('total_amount', { mode: 'number' }).notNull(),
  amountPaid: bigint('amount_paid', { mode: 'number' }).notNull(),
  changeAmount: bigint('change_amount', { mode: 'number' }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const saleItems = pgTable('sale_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  saleId: uuid('sale_id')
    .notNull()
    .references(() => salesTransactions.id, { onDelete: 'cascade' }),
  medicineId: uuid('medicine_id')
    .notNull()
    .references(() => medicines.id, { onDelete: 'restrict' }),
  uomUnitName: varchar('uom_unit_name', { length: 32 }).notNull(),
  qtyInUom: integer('qty_in_uom').notNull(),
  multiplierToBase: integer('multiplier_to_base').notNull(),
  totalBaseQty: integer('total_base_qty').notNull(),
  unitSellingPrice: integer('unit_selling_price').notNull(),
  subtotal: bigint('subtotal', { mode: 'number' }).notNull(),
});

export const saleItemBatchAllocations = pgTable(
  'sale_item_batch_allocations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    saleItemId: uuid('sale_item_id')
      .notNull()
      .references(() => saleItems.id, { onDelete: 'cascade' }),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => medicineBatches.id, { onDelete: 'restrict' }),
    batchNumberSnapshot: varchar('batch_number_snapshot', {
      length: 100,
    }).notNull(),
    expiryDateSnapshot: date('expiry_date_snapshot').notNull(),
    allocatedBaseQty: integer('allocated_base_qty').notNull(),
    unitCostPriceSnapshot: numeric('unit_cost_price_snapshot', {
      precision: 14,
      scale: 4,
    }).notNull(),
  },
  (table) => [
    check(
      'chk_allocated_base_qty_positive',
      sql`${table.allocatedBaseQty} > 0`,
    ),
  ],
);

export const expenseEntries = pgTable(
  'expense_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    expenseDate: date('expense_date').notNull(),
    category: expenseCategoryEnum('category').notNull(),
    description: varchar('description', { length: 255 }).notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    paymentMethod: paymentMethodEnum('payment_method').notNull(),
    recordedByUserId: uuid('recorded_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('idx_expense_entries_date').on(table.expenseDate),
    check('chk_expense_entries_amount_positive', sql`${table.amount} > 0`),
  ],
);

// ============================================================================
// 6. DOMAIN TABLES (US-05 & US-06: DEFEKTA & ELECTRONIC PURCHASE ORDERS / SP-EL)
// ============================================================================

export const purchaseOrders = pgTable('purchase_orders', {
  id: uuid('id').defaultRandom().primaryKey(),
  spNumber: varchar('sp_number', { length: 64 }).notNull().unique(),
  idempotencyKey: varchar('idempotency_key', { length: 256 }).unique(),
  requestHash: varchar('request_hash', { length: 64 }),
  supplierId: uuid('supplier_id')
    .notNull()
    .references(() => suppliers.id, { onDelete: 'restrict' }),
  pharmacistId: uuid('pharmacist_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  pharmacistSipaSnapshot: varchar('pharmacist_sipa_snapshot', {
    length: 100,
  }).notNull(),
  status: poStatusEnum('status').notNull().default('ISSUED'),
  emailSentAt: timestamp('email_sent_at', { withTimezone: true }),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const purchaseOrderItems = pgTable(
  'purchase_order_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    purchaseOrderId: uuid('purchase_order_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    medicineId: uuid('medicine_id')
      .notNull()
      .references(() => medicines.id, { onDelete: 'restrict' }),
    orderedBaseQty: integer('ordered_base_qty').notNull(),
    estimatedUnitCost: numeric('estimated_unit_cost', {
      precision: 14,
      scale: 4,
    }),
    marketplaceRequirementId: uuid('marketplace_requirement_id')
      .references(() => marketplacePurchaseRequestRequirements.id, { onDelete: 'restrict' }),
    offerVersionId: uuid('offer_version_id')
      .references(() => supplierOfferVersions.id, { onDelete: 'restrict' }),
    quantityPacks: integer('quantity_packs'),
    packageLabel: varchar('package_label', { length: 32 }),
    unitsPerPack: integer('units_per_pack'),
    pricePerPack: integer('price_per_pack'),
  },
  (table) => [
    check('chk_ordered_base_qty_positive', sql`${table.orderedBaseQty} > 0`),
    check('chk_purchase_order_marketplace_snapshot', sql`
      (${table.marketplaceRequirementId} IS NULL AND ${table.offerVersionId} IS NULL AND
        ${table.quantityPacks} IS NULL AND ${table.packageLabel} IS NULL AND
        ${table.unitsPerPack} IS NULL AND ${table.pricePerPack} IS NULL) OR
      (${table.marketplaceRequirementId} IS NOT NULL AND ${table.offerVersionId} IS NOT NULL AND
        ${table.quantityPacks} IS NOT NULL AND ${table.quantityPacks} > 0 AND
        ${table.packageLabel} IS NOT NULL AND ${table.unitsPerPack} IS NOT NULL AND
        ${table.unitsPerPack} > 0 AND ${table.pricePerPack} IS NOT NULL AND ${table.pricePerPack} >= 0)
    `),
  ],
);

export interface InvoiceReceiptProgressSnapshot {
  purchaseOrder: {
    purchaseOrderId: string;
    receiptStatus: 'NOT_RECEIVED' | 'PARTIALLY_RECEIVED' | 'COMPLETE';
    items: Array<{
      purchaseOrderItemId: string;
      orderedBaseQty: number;
      receivedBaseQty: number;
      remainingBaseQty: number;
    }>;
  };
  request: {
    requestId: string;
    requirements: Array<{
      medicineId: string;
      baseUnit: string;
      requestedBaseQty: number;
      orderedBaseQty: number;
      notOrderedBaseQty: number;
      receivedBaseQty: number;
      awaitingReceiptBaseQty: number;
    }>;
  };
}

export const invoiceReceiptAttempts = pgTable(
  'invoice_receipt_attempts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull(),
    requestHash: varchar('request_hash', { length: 64 }).notNull(),
    purchaseOrderId: uuid('purchase_order_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'restrict' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => pbfInvoices.id, { onDelete: 'restrict' }),
    progressAtPosting: jsonb('progress_at_posting')
      .$type<InvoiceReceiptProgressSnapshot>()
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_invoice_receipt_attempt_idempotency_key').on(table.idempotencyKey),
    uniqueIndex('uq_invoice_receipt_attempt_invoice').on(table.invoiceId),
    index('idx_invoice_receipt_attempt_purchase_order').on(
      table.purchaseOrderId,
      table.createdAt,
    ),
    check(
      'chk_invoice_receipt_attempt_hash_format',
      sql`${table.requestHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'chk_invoice_receipt_attempt_key_nonempty',
      sql`length(trim(${table.idempotencyKey})) > 0`,
    ),
  ],
);

// ============================================================================
// 7. DRIZZLE RELATIONS
// ============================================================================

export const categoriesRelations = relations(categories, ({ many }) => ({
  medicines: many(medicines),
}));

export const medicinesRelations = relations(medicines, ({ one, many }) => ({
  category: one(categories, {
    fields: [medicines.categoryId],
    references: [categories.id],
  }),
  uomConversions: many(medicineUomConversions),
  batches: many(medicineBatches),
  stockCards: many(stockCards),
  supplierProducts: many(supplierProducts),
}));

export const supplierProductsRelations = relations(
  supplierProducts,
  ({ one }) => ({
    supplier: one(suppliers, {
      fields: [supplierProducts.supplierId],
      references: [suppliers.id],
    }),
    medicine: one(medicines, {
      fields: [supplierProducts.medicineId],
      references: [medicines.id],
    }),
    confirmedBy: one(users, {
      fields: [supplierProducts.confirmedByUserId],
      references: [users.id],
    }),
  }),
);

export const medicineUomConversionsRelations = relations(
  medicineUomConversions,
  ({ one }) => ({
    medicine: one(medicines, {
      fields: [medicineUomConversions.medicineId],
      references: [medicines.id],
    }),
  }),
);

export const medicineBatchesRelations = relations(
  medicineBatches,
  ({ one, many }) => ({
    medicine: one(medicines, {
      fields: [medicineBatches.medicineId],
      references: [medicines.id],
    }),
    supplier: one(suppliers, {
      fields: [medicineBatches.supplierId],
      references: [suppliers.id],
    }),
    stockCards: many(stockCards),
  }),
);

export const pbfInvoicesRelations = relations(pbfInvoices, ({ one, many }) => ({
  supplier: one(suppliers, {
    fields: [pbfInvoices.supplierId],
    references: [suppliers.id],
  }),
  receivedBy: one(users, {
    fields: [pbfInvoices.receivedByUserId],
    references: [users.id],
  }),
  purchaseOrder: one(purchaseOrders, {
    fields: [pbfInvoices.purchaseOrderId],
    references: [purchaseOrders.id],
  }),
  items: many(pbfInvoiceItems),
}));

export const pbfInvoiceItemsRelations = relations(
  pbfInvoiceItems,
  ({ one }) => ({
    invoice: one(pbfInvoices, {
      fields: [pbfInvoiceItems.invoiceId],
      references: [pbfInvoices.id],
    }),
    medicine: one(medicines, {
      fields: [pbfInvoiceItems.medicineId],
      references: [medicines.id],
    }),
    batch: one(medicineBatches, {
      fields: [pbfInvoiceItems.batchId],
      references: [medicineBatches.id],
    }),
    purchaseOrderItem: one(purchaseOrderItems, {
      fields: [pbfInvoiceItems.purchaseOrderItemId],
      references: [purchaseOrderItems.id],
    }),
  }),
);

export const salesTransactionsRelations = relations(
  salesTransactions,
  ({ one, many }) => ({
    cashier: one(users, {
      fields: [salesTransactions.cashierId],
      references: [users.id],
    }),
    items: many(saleItems),
  }),
);

export const saleItemsRelations = relations(saleItems, ({ one, many }) => ({
  sale: one(salesTransactions, {
    fields: [saleItems.saleId],
    references: [salesTransactions.id],
  }),
  medicine: one(medicines, {
    fields: [saleItems.medicineId],
    references: [medicines.id],
  }),
  allocations: many(saleItemBatchAllocations),
}));

export const saleItemBatchAllocationsRelations = relations(
  saleItemBatchAllocations,
  ({ one }) => ({
    saleItem: one(saleItems, {
      fields: [saleItemBatchAllocations.saleItemId],
      references: [saleItems.id],
    }),
    batch: one(medicineBatches, {
      fields: [saleItemBatchAllocations.batchId],
      references: [medicineBatches.id],
    }),
  }),
);

export const purchaseOrdersRelations = relations(
  purchaseOrders,
  ({ one, many }) => ({
    supplier: one(suppliers, {
      fields: [purchaseOrders.supplierId],
      references: [suppliers.id],
    }),
    pharmacist: one(users, {
      fields: [purchaseOrders.pharmacistId],
      references: [users.id],
    }),
    items: many(purchaseOrderItems),
  }),
);

export const purchaseOrderItemsRelations = relations(
  purchaseOrderItems,
  ({ one, many }) => ({
    purchaseOrder: one(purchaseOrders, {
      fields: [purchaseOrderItems.purchaseOrderId],
      references: [purchaseOrders.id],
    }),
    medicine: one(medicines, {
      fields: [purchaseOrderItems.medicineId],
      references: [medicines.id],
    }),
    invoiceItems: many(pbfInvoiceItems),
  }),
);

export const marketplacePurchaseRequests = pgTable(
  'marketplace_purchase_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pharmacistId: uuid('pharmacist_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    origin: varchar('origin', { length: 16 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check('chk_marketplace_purchase_request_origin', sql`${table.origin} in ('DEFEKTA', 'MARKETPLACE')`),
    index('idx_marketplace_purchase_requests_created').on(table.createdAt),
  ],
);

export const marketplacePurchaseRequestRequirements = pgTable(
  'marketplace_purchase_request_requirements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => marketplacePurchaseRequests.id, { onDelete: 'cascade' }),
    medicineId: uuid('medicine_id')
      .notNull()
      .references(() => medicines.id, { onDelete: 'restrict' }),
    baseUnit: varchar('base_unit', { length: 32 }).notNull(),
    requestedBaseQty: integer('requested_base_qty').notNull(),
  },
  (table) => [
    uniqueIndex('uq_marketplace_purchase_requirement_medicine').on(table.requestId, table.medicineId),
    check('chk_marketplace_purchase_requirement_qty', sql`${table.requestedBaseQty} > 0`),
  ],
);

export const marketplacePurchaseReviews = pgTable(
  'marketplace_purchase_reviews',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
    pharmacistId: uuid('pharmacist_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    requestId: uuid('request_id')
      .references(() => marketplacePurchaseRequests.id, { onDelete: 'restrict' }),
    requestHash: varchar('request_hash', { length: 64 }).notNull(),
    snapshot: jsonb('snapshot').$type<MarketplacePurchaseReviewSnapshot>().notNull(),
    state: varchar('state', { length: 16 }).notNull().default('PENDING'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  },
  (table) => [
    check('chk_marketplace_purchase_review_state', sql`${table.state} in ('PENDING', 'CONFIRMED')`),
    index('idx_marketplace_purchase_reviews_request').on(table.requestId, table.createdAt),
  ],
);

export const marketplacePurchaseIssueAttempts = pgTable(
  'marketplace_purchase_issue_attempts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => marketplacePurchaseRequests.id, { onDelete: 'cascade' }),
    reviewId: uuid('review_id')
      .notNull()
      .references(() => marketplacePurchaseReviews.id, { onDelete: 'restrict' }),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull().unique(),
    requestHash: varchar('request_hash', { length: 64 }).notNull(),
    state: varchar('state', { length: 16 }).notNull().default('IN_PROGRESS'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('uq_marketplace_issue_attempt_review').on(table.reviewId),
    check('chk_marketplace_issue_attempt_state', sql`${table.state} in ('IN_PROGRESS', 'COMPLETED')`),
    index('idx_marketplace_issue_attempt_request').on(table.requestId, table.createdAt),
  ],
);

export const marketplacePurchaseRequestGroups = pgTable(
  'marketplace_purchase_request_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => marketplacePurchaseRequests.id, { onDelete: 'cascade' }),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    purchaseOrderId: uuid('purchase_order_id')
      .references(() => purchaseOrders.id, { onDelete: 'restrict' }),
    issueStatus: varchar('issue_status', { length: 24 }).notNull(),
    issueCode: varchar('issue_code', { length: 64 }),
    issueDetails: jsonb('issue_details').$type<Record<string, unknown> | null>(),
    selectionSnapshot: jsonb('selection_snapshot')
      .$type<MarketplacePurchaseReviewSnapshot['selections']>()
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_marketplace_purchase_request_supplier').on(table.requestId, table.supplierId),
    uniqueIndex('uq_marketplace_purchase_group_purchase_order').on(table.purchaseOrderId),
    check('chk_marketplace_purchase_group_issue_status', sql`${table.issueStatus} in ('ISSUING', 'ISSUED', 'REVIEW_REQUIRED', 'ISSUE_FAILED')`),
    check('chk_marketplace_purchase_group_issue_result', sql`
      (${table.issueStatus} = 'ISSUED' AND ${table.purchaseOrderId} IS NOT NULL AND ${table.issueCode} IS NULL) OR
      (${table.issueStatus} = 'ISSUING' AND ${table.purchaseOrderId} IS NULL AND ${table.issueCode} IS NULL) OR
      (${table.issueStatus} in ('REVIEW_REQUIRED', 'ISSUE_FAILED') AND ${table.purchaseOrderId} IS NULL AND ${table.issueCode} IS NOT NULL)
    `),
    index('idx_marketplace_purchase_groups_request').on(table.requestId),
  ],
);

export const marketplacePurchaseEmailAttempts = pgTable(
  'marketplace_purchase_email_attempts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    purchaseOrderId: uuid('purchase_order_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull(),
    requestHash: varchar('request_hash', { length: 64 }).notNull(),
    status: varchar('status', { length: 24 }).notNull().default('IN_PROGRESS'),
    issueCode: varchar('issue_code', { length: 64 }),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('uq_marketplace_purchase_email_key').on(table.purchaseOrderId, table.idempotencyKey),
    uniqueIndex('uq_marketplace_purchase_email_in_progress')
      .on(table.purchaseOrderId)
      .where(sql`${table.status} = 'IN_PROGRESS'`),
    check('chk_marketplace_purchase_email_status', sql`${table.status} in ('IN_PROGRESS', 'SENT', 'FAILED', 'DELIVERY_UNKNOWN')`),
    index('idx_marketplace_purchase_email_latest').on(table.purchaseOrderId, table.createdAt),
  ],
);

// ============================================================================
// 8. INFERRED TYPESCRIPT TYPES FOR ZERO-HALLUCINATION GROUNDING
// ============================================================================

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
export type CategoryRow = typeof categories.$inferSelect;
export type MedicineRow = typeof medicines.$inferSelect;
export type MedicineUomRow = typeof medicineUomConversions.$inferSelect;
export type SupplierRow = typeof suppliers.$inferSelect;
export type SupplierProductRow = typeof supplierProducts.$inferSelect;
export type NewSupplierProductRow = typeof supplierProducts.$inferInsert;
export type MarketplaceOfferImportRow = typeof marketplaceOfferImports.$inferSelect;
export type NewMarketplaceOfferImportRow = typeof marketplaceOfferImports.$inferInsert;
export type MarketplaceOfferImportLineRow = typeof marketplaceOfferImportRows.$inferSelect;
export type NewMarketplaceOfferImportLineRow = typeof marketplaceOfferImportRows.$inferInsert;
export type MedicineBatchRow = typeof medicineBatches.$inferSelect;
export type PbfInvoiceRow = typeof pbfInvoices.$inferSelect;
export type PbfInvoiceItemRow = typeof pbfInvoiceItems.$inferSelect;
export type StockCardRow = typeof stockCards.$inferSelect;
export type SalesTransactionRow = typeof salesTransactions.$inferSelect;
export type SaleItemRow = typeof saleItems.$inferSelect;
export type SaleItemBatchAllocationRow =
  typeof saleItemBatchAllocations.$inferSelect;
export type PurchaseOrderRow = typeof purchaseOrders.$inferSelect;
export type PurchaseOrderItemRow = typeof purchaseOrderItems.$inferSelect;
export type MarketplacePurchaseRequestRow = typeof marketplacePurchaseRequests.$inferSelect;
export type MarketplacePurchaseRequirementRow = typeof marketplacePurchaseRequestRequirements.$inferSelect;
export type MarketplacePurchaseReviewRow = typeof marketplacePurchaseReviews.$inferSelect;
export type MarketplacePurchaseRequestGroupRow = typeof marketplacePurchaseRequestGroups.$inferSelect;
