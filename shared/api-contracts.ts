/**
 * Shared API Contracts
 * Single source of truth for API routes, payload structures, and response envelopes.
 */

export type UserRole = 'OWNER' | 'PHARMACIST' | 'CASHIER';
export type DrugClassification =
  | 'BEBAS'
  | 'BEBAS_TERBATAS'
  | 'KERAS'
  | 'PSIKOTROPIKA'
  | 'NARKOTIKA';
export type ParetoClass = 'A' | 'B' | 'C';
export type PricingTier = 'REGULAR' | 'PARTNER';
export type PaymentMethod = 'CASH' | 'QRIS' | 'DEBIT';
export type PaymentStatus = 'UNPAID' | 'PAID';
export type ExpenseCategory = 'RENT' | 'UTILITIES' | 'SALARY' | 'SUPPLIES' | 'TRANSPORT' | 'MAINTENANCE' | 'TAX' | 'OTHER';
export type StockMovementType = 'IN_INVOICE' | 'OUT_SALE' | 'ADJUSTMENT';
export type BatchExpiryStatus = 'ACTIVE' | 'NEAR_EXPIRY' | 'EXPIRED';
export type PurchaseOrderStatus = 'ISSUED' | 'SENT_EMAIL' | 'RECEIVED';
export type ActiveAlertType =
  | 'LOW_STOCK'
  | 'OUT_OF_STOCK'
  | 'NEAR_EXPIRY'
  | 'UNPAID_INVOICE'
  | 'SIPA_EXPIRY';

export interface ActiveAlertDto {
  id: string;
  type: ActiveAlertType;
  severity: 'urgent' | 'warning';
  title: string;
  detail: string;
  affectedCount: number;
  href: string;
}

export interface ActiveAlertsResponseDto {
  activeCount: number;
  items: ActiveAlertDto[];
}

export interface OutletOverviewTotalsDto {
  revenue: number;
  costOfGoodsSold: number;
  transactionCount: number;
  expenseTotal: number;
  unpaidInvoiceTotal: number;
  unpaidInvoiceCount: number;
  lowStockProducts: number;
  outOfStockProducts: number;
}

export interface OutletOverviewDto {
  period: { dateFrom: string; dateTo: string; timeZone: 'Asia/Jakarta' };
  filter: string | null;
  outlets: Array<{ id: string | null; name: string }>;
  totals: OutletOverviewTotalsDto;
  rows: Array<{ id: string | null; name: string; totals: OutletOverviewTotalsDto }>;
}

export interface FinancialReportDto {
  period: { dateFrom: string; dateTo: string; timeZone: 'Asia/Jakarta' };
  summary: {
    revenue: number;
    costOfGoodsSold: number;
    grossProfit: number;
    grossMarginPercent: number;
    transactionCount: number;
    averageTransactionValue: number;
    purchaseTotal: number;
    expenseTotal: number;
    operatingResultAfterRecordedExpenses: number;
    unpaidInvoiceTotal: number;
    overdueInvoiceTotal: number;
    unpaidInvoiceCount: number;
    overdueInvoiceCount: number;
  };
  dailyTrend: Array<{
    date: string;
    revenue: number;
    costOfGoodsSold: number;
    grossProfit: number;
    transactions: number;
  }>;
  paymentBreakdown: Array<{ method: PaymentMethod; transactions: number; revenue: number }>;
  topProducts: Array<{
    medicineId: string;
    medicineName: string;
    sku: string;
    quantityBase: number;
    revenue: number;
    costOfGoodsSold: number;
    grossProfit: number;
  }>;
  purchasesByDay: Array<{ date: string; total: number; count: number }>;
  expenses: Array<{
    id: string;
    expenseDate: string;
    category: ExpenseCategory;
    description: string;
    amount: number;
    paymentMethod: PaymentMethod;
    recordedByFullName: string;
  }>;
  outstandingInvoices: Array<{
    id: string;
    invoiceNumber: string;
    supplierName: string;
    invoiceDate: string;
    dueDate: string;
    totalAmount: number;
    paymentStatus: PaymentStatus;
  }>;
}

export const API_ROUTES = {
  KFA: { PRODUCTS: '/api/v1/kfa/products' },
  HEALTH: '/api/v1/health',
  OUTLETS: {
    LIST: '/api/v1/outlets',
    CREATE: '/api/v1/outlets',
    OVERVIEW: '/api/v1/outlets/overview',
    CREATE_STAFF: (id: string) => `/api/v1/outlets/${id}/staff`,
    CREATE_STAFF_INVITATION: (id: string) => `/api/v1/outlets/${id}/staff-invitations`,
  },
  AUTH: {
    CONFIG: '/api/v1/auth/config',
    REGISTER: '/api/v1/auth/register',
    LOGIN: '/api/v1/auth/login',
    REFRESH: '/api/v1/auth/refresh',
    LOGOUT: '/api/v1/auth/logout',
    ME: '/api/v1/auth/me',
    UPDATE_PROFILE: '/api/v1/auth/me',
    STAFF_INVITATION: (token: string) => `/api/v1/auth/staff-invitations/${encodeURIComponent(token)}`,
    ACCEPT_STAFF_INVITATION: (token: string) => `/api/v1/auth/staff-invitations/${encodeURIComponent(token)}/accept`,
  },
  USERS: {
    LIST: '/api/v1/users',
    UPDATE_ROLE_SIPA: (id: string) => `/api/v1/users/${id}/role`,
  },
  CATEGORIES: {
    LIST: '/api/v1/categories',
    CREATE: '/api/v1/categories',
    UPDATE: (id: string) => `/api/v1/categories/${id}`,
  },
  MEDICINES: {
    LIST: '/api/v1/medicines',
    DETAIL: (id: string) => `/api/v1/medicines/${id}`,
    CREATE: '/api/v1/medicines',
    UPDATE: (id: string) => `/api/v1/medicines/${id}`,
    DELETE: (id: string) => `/api/v1/medicines/${id}`,
    UPLOAD_IMAGE: (id: string) => `/api/v1/medicines/${id}/image`,
  },
  SUPPLIERS: {
    LIST: '/api/v1/suppliers',
    CREATE: '/api/v1/suppliers',
    UPDATE: (id: string) => `/api/v1/suppliers/${id}`,
  },
  INVOICES: {
    LIST: '/api/v1/invoices',
    DETAIL: (id: string) => `/api/v1/invoices/${id}`,
    CREATE: '/api/v1/invoices',
    UPLOAD_SCAN: (id: string) => `/api/v1/invoices/${id}/scan`,
    VIEW_SCAN: (id: string) => `/api/v1/invoices/${id}/scan`,
  },
  MARKETPLACE: {
    OFFER_IMPORTS: '/api/v1/marketplace/offer-imports',
    OFFER_IMPORT_PREVIEW: (id: string) => `/api/v1/marketplace/offer-imports/${id}`,
    OFFER_IMPORT_PUBLICATION_REVIEW: (id: string) =>
      `/api/v1/marketplace/offer-imports/${id}/publication-review`,
    PUBLISH_OFFER_IMPORT: (id: string) => `/api/v1/marketplace/offer-imports/${id}/publish`,
    OFFER_IMPORT_ROW_MAPPING: (importId: string, rowId: string) =>
      `/api/v1/marketplace/offer-imports/${importId}/rows/${rowId}/mapping`,
    SUPPLIER_DIRECTORY: '/api/v1/marketplace/suppliers',
    CATALOG: '/api/v1/marketplace/catalog',
    REFERENCE_SNAPSHOT: '/api/v1/marketplace/reference-snapshot',
    OFFERS: '/api/v1/marketplace/offers',
    VALIDATE_SELECTION: '/api/v1/marketplace/selections/validate',
    PURCHASE_REQUESTS: '/api/v1/procurement/marketplace-requests',
    REVIEW_PURCHASE_REQUEST: '/api/v1/procurement/marketplace-requests/review',
    PURCHASE_REQUEST_REVIEW: (token: string) =>
      `/api/v1/procurement/marketplace-requests/reviews/${encodeURIComponent(token)}`,
    ISSUE_PURCHASE_REQUEST: '/api/v1/procurement/marketplace-requests/issue',
    PURCHASE_REQUEST_DETAIL: (requestId: string) =>
      `/api/v1/procurement/marketplace-requests/${requestId}`,
  },
  INVENTORY: {
    BATCHES: '/api/v1/inventory/batches',
    STOCK_CARDS: '/api/v1/inventory/stock-cards',
  },
  SALES: {
    PREVIEW_FEFO: '/api/v1/sales/preview-fefo',
    CHECKOUT: '/api/v1/sales/checkout',
    LIST: '/api/v1/sales',
    DETAIL: (id: string) => `/api/v1/sales/${id}`,
  },
  ANALYTICS: {
    PARETO: '/api/v1/analytics/pareto',
    RECALCULATE_PARETO: '/api/v1/analytics/pareto/recalculate',
    FINANCIAL_REPORT: '/api/v1/analytics/financial-report',
  },
  DISPENSINGS: {
    CONFIG: '/api/v1/dispensings/config',
    LOOKUP: '/api/v1/dispensings/lookup',
    CONFIRM: '/api/v1/dispensings/confirm',
  },
  EXPENSES: {
    LIST: '/api/v1/expenses',
    CREATE: '/api/v1/expenses',
  },
  PROCUREMENT: {
    DEFEKTA: '/api/v1/procurement/defekta',
    PURCHASE_ORDERS: '/api/v1/procurement/purchase-orders',
    PURCHASE_ORDER_DETAIL: (id: string) => `/api/v1/procurement/purchase-orders/${id}`,
    RESEND_PURCHASE_ORDER: (id: string) => `/api/v1/procurement/purchase-orders/${id}/resend`,
    PURCHASE_ORDER_RECEIPT_CONTEXT: (id: string) =>
      `/api/v1/procurement/purchase-orders/${id}/receipt-context`,
    PURCHASE_ORDER_RECEIPTS: (id: string) =>
      `/api/v1/procurement/purchase-orders/${id}/receipts`,
  },
  NOTIFICATIONS: {
    ACTIVE: '/api/v1/notifications',
    HISTORY: '/api/v1/notifications/history',
    MARK_HISTORY_READ: (id: string) => `/api/v1/notifications/history/${id}/read`,
    NEAR_EXPIRY_DIGEST: '/api/v1/notifications/near-expiry-digest',
  },
} as const;

export interface CreateExpenseRequestDto {
  expenseDate: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  paymentMethod: PaymentMethod;
}

export interface AuthConfigDto {
  registrationMode: 'demo_open' | 'owner_managed';
  publicRegistrationEnabled: boolean;
  isDemoMode: boolean;
  businessTimezone: 'Asia/Jakarta';
  businessDate: string;
}

// ============================================================================
// 1. AUTH & USER CONTRACTS (US-01)
// ============================================================================

export interface AuthUserDto {
  id: string;
  email: string;
  fullName: string;
  bio: string | null;
  role: UserRole;
  noSipa: string | null;
  sipaExpiryDate: string | null;
  isSipaActive: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface RegisterRequestDto {
  email: string;
  password: string;
  fullName: string;
  pharmacyName?: string;
}

export type StaffRole = Exclude<UserRole, 'OWNER'>;

export interface CreateStaffInvitationDto {
  email: string;
  fullName: string;
  role: StaffRole;
}

export interface StaffInvitationDetailsDto {
  email: string;
  fullName: string;
  role: StaffRole;
  pharmacyName: string;
  expiresAt: string;
}

export interface StaffInvitationCreatedDto {
  email: string;
  role: StaffRole;
  expiresAt: string;
}

export interface AcceptStaffInvitationDto {
  password: string;
}

export type OutletListDto = {
  mode: 'legacy' | 'owner' | 'staff';
  outlets: Array<{ id: string; name: string }>;
};

export type CreateOutletStaffDto = Omit<RegisterRequestDto, 'pharmacyName'>;

export interface LoginRequestDto {
  email: string;
  password: string;
}

export interface AuthTokenResponseDto {
  accessToken: string;
  refreshToken: string;
  user: AuthUserDto;
}

export interface UpdateUserRoleSipaRequestDto {
  role: UserRole;
  noSipa?: string | null;
  sipaExpiryDate?: string | null;
}

// ============================================================================
// 2. MASTER OBAT & MULTI-UOM CONTRACTS (US-02)
// ============================================================================

export interface UomConversionInputDto {
  unitName: string;
  multiplierToBase: number;
  sellingPriceRegular: number;
  sellingPricePartner: number;
  barcode?: string | null;
}

export interface MedicineUomDto extends UomConversionInputDto {
  id: string;
  medicineId: string;
}

export interface KfaProductDto {
  code: string;
  name: string;
  tradeName: string | null;
  strength: string | null;
  dosageForm: string | null;
  manufacturer: string | null;
  registrationNumber: string | null;
}

export interface KfaSearchResponseDto {
  items: KfaProductDto[];
  page: number;
  hasMore: boolean;
  mode: 'fixture' | 'sandbox';
}

export interface MedicineSummaryDto {
  kfaCode?: string | null;
  kfaMode?: 'fixture' | 'sandbox' | null;
  id: string;
  sku: string;
  name: string;
  categoryId: string;
  categoryName: string;
  activeIngredient: string;
  baseUnit: string;
  classification: DrugClassification;
  paretoClass: ParetoClass;
  minStockBaseUnit: number;
  totalActiveStockBaseUnit: number;
  earliestExpiryDate: string | null;
  imagePath: string | null;
  isActive: boolean;
  uomConversions: MedicineUomDto[];
}

export interface CreateMedicineRequestDto {
  kfaCode?: string | null;
  sku: string;
  name: string;
  categoryId: string;
  activeIngredient: string;
  baseUnit: string;
  classification: DrugClassification;
  minStockBaseUnit: number;
  uomConversions: UomConversionInputDto[];
}

// ============================================================================
// 3. PBF INVOICES, BATCHES, & STOCK CARDS CONTRACTS (US-03)
// ============================================================================

export interface SupplierDto {
  id: string;
  code: string;
  name: string;
  email: string;
  phone: string;
  izinPbfNo: string;
  address: string;
  isActive: boolean;
}

export const MARKETPLACE_CSV_HEADERS = [
  'supplier_sku',
  'product_name',
  'package_label',
  'units_per_pack',
  'price_per_pack',
  'min_order_packs',
  'available_packs',
  'observed_at',
  'valid_until',
  'estimated_delivery_days',
] as const;

export type MarketplaceCsvHeader = (typeof MARKETPLACE_CSV_HEADERS)[number];
export type MarketplaceOfferImportValidationStatus = 'INVALID' | 'VALID_UNMAPPED';

export type MarketplaceOfferImportRowStatus =
  | 'INVALID'
  | 'VALID_UNMAPPED'
  | 'MAPPING_REVIEW_REQUIRED'
  | 'READY_TO_PUBLISH';

export type MarketplaceOfferMappingReviewReason =
  | 'PACKAGE_CHANGED'
  | 'MAPPING_CHANGED'
  | 'CATALOG_CHANGED';

export interface MarketplaceOfferImportSummaryDto {
  totalRows: number;
  validUnmappedRows: number;
  mappingReviewRequiredRows: number;
  readyToPublishRows: number;
  invalidRows: number;
}

export interface MarketplaceOfferRowMappingDto {
  medicineId: string;
  medicineSku: string;
  medicineName: string;
  catalogUnitName: string;
  baseUnit: string;
  multiplierToBase: number;
  confirmedMappingRevision: number;
}

export interface MarketplaceOfferPreviousPackageDto {
  packageLabel: string;
  unitsPerPack: number;
  baseUnit: string;
}

export interface ConfirmMarketplaceOfferImportMappingRequestDto {
  medicineId: string;
  catalogUnitName: string;
  expectedBaseUnit: string;
  expectedMultiplierToBase: number;
  expectedMappingRevision: number | null;
}

export interface ConfirmMarketplaceOfferImportMappingResponseDto {
  importId: string;
  row: MarketplaceOfferImportRowDto;
  summary: MarketplaceOfferImportSummaryDto;
}

export interface MarketplaceOfferImportDto {
  id: string;
  supplier: Pick<SupplierDto, 'id' | 'name'>;
  fileName: string;
  uploadedAt: string;
  status: 'PREVIEW_READY';
  summary: MarketplaceOfferImportSummaryDto;
}

export interface MarketplaceOfferImportRowDto {
  id: string;
  sourceLine: number;
  publishedOfferVersionId: string | null;
  status: MarketplaceOfferImportRowStatus;
  mappingRevision: number | null;
  mappingReviewReason: MarketplaceOfferMappingReviewReason | null;
  previousPackage: MarketplaceOfferPreviousPackageDto | null;
  mapping: MarketplaceOfferRowMappingDto | null;
  rawCells: Record<MarketplaceCsvHeader, string | null>;
  values: {
    supplierSku: string;
    productName: string;
    packageLabel: string;
    unitsPerPack: number;
    pricePerPack: number;
    minOrderPacks: number;
    availablePacks: number | null;
    observedAt: string;
    validUntil: string;
    estimatedDeliveryDays: number | null;
  } | null;
  issues: Array<{
    code: string;
    sourceLine: number | null;
    column: MarketplaceCsvHeader | null;
    message: string;
  }>;
}

export interface MarketplaceOfferImportPreviewDto extends MarketplaceOfferImportDto {
  page: number;
  limit: number;
  matchedRows: number;
  rows: MarketplaceOfferImportRowDto[];
}

export type MarketplacePublicationDecision =
  | 'NEW'
  | 'UPDATE'
  | 'HISTORY_ONLY'
  | 'UNCHANGED'
  | 'BLOCKED'
  | 'ALREADY_PUBLISHED';

export type MarketplacePublicationBlockReason =
  | 'INVALID_CSV_ROW'
  | 'MAPPING_REQUIRED'
  | 'MAPPING_REVIEW_REQUIRED'
  | 'SUPPLIER_INACTIVE';

export interface MarketplacePublicationOfferFactsDto {
  pricePerPack: number;
  packageLabel: string;
  unitsPerPack: number;
  observedAt: string;
  validUntil: string;
}

export interface MarketplacePublicationCurrentOfferDto extends MarketplacePublicationOfferFactsDto {
  offerVersionId: string;
}

export interface MarketplacePublicationReviewRowDto {
  rowId: string;
  sourceLine: number;
  supplierSku: string | null;
  decision: MarketplacePublicationDecision;
  mappingRevision: number | null;
  publishedOfferVersionId: string | null;
  currentOffer: MarketplacePublicationCurrentOfferDto | null;
  proposedOffer: MarketplacePublicationOfferFactsDto | null;
  reason: MarketplacePublicationBlockReason | null;
}

export interface MarketplacePublicationReviewDto {
  importId: string;
  reviewToken: string;
  latestPublication: PublishMarketplaceOfferImportResponseDto | null;
  summary: {
    publishableRows: number;
    excludeRequiredRows: number;
    alreadyPublishedRows: number;
  };
  rows: MarketplacePublicationReviewRowDto[];
}

export interface PublishMarketplaceOfferImportRequestDto {
  reviewToken: string;
  publishRowIds: string[];
  excludeRowIds: string[];
}

export interface PublishMarketplaceOfferImportResponseDto {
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

export type MarketplaceOfferAvailability =
  | 'REPORTED_AVAILABLE'
  | 'REPORTED_ZERO'
  | 'UNREPORTED';

export type MarketplaceOfferBlockedReason =
  | 'OFFER_EXPIRED'
  | 'SUPPLIER_INACTIVE'
  | 'MEDICINE_NOT_ACTIVE'
  | 'MAPPING_CHANGED'
  | 'OUT_OF_STOCK'
  | 'MIN_ORDER_EXCEEDS_AVAILABILITY';

export interface MarketplaceOfferDto {
  offerVersionId: string;
  supplierId: string;
  supplierName: string;
  supplierSku: string;
  packageLabel: string;
  unitsPerPack: number;
  pricePerPack: number;
  pricePerBaseUnit: string;
  minOrderPacks: number;
  availablePacks: number | null;
  estimatedDeliveryDays: number | null;
  observedAt: string;
  validUntil: string;
  availability: MarketplaceOfferAvailability;
  selectable: boolean;
  blockedReason: MarketplaceOfferBlockedReason | null;
}

export interface MarketplaceOffersResponseDto {
  medicineId: string;
  baseUnit: string;
  asOf: string;
  offers: MarketplaceOfferDto[];
}

export type MarketplaceDirectoryAvailabilityFilter = 'ALL' | 'SELECTABLE' | 'BLOCKED';
export type MarketplaceDirectorySort = 'name' | 'updated';

export interface MarketplaceDirectoryQueryDto {
  q?: string;
  supplierId?: string;
  productQ?: string;
  availability?: MarketplaceDirectoryAvailabilityFilter;
  sort?: MarketplaceDirectorySort;
  page?: number;
  limit?: 10 | 25 | 50;
}

export interface MarketplaceSupplierDirectoryItemDto {
  supplierId: string;
  supplierName: string;
  location: string | null;
  logoUrl: string | null;
  offerCount: number;
  selectableOfferCount: number;
  latestObservedAt: string | null;
  blockedReason: MarketplaceOfferBlockedReason | null;
}

export type MarketplaceSupplierDirectoryResponseDto = PaginatedResponse<MarketplaceSupplierDirectoryItemDto>;

export interface MarketplaceCatalogItemDto {
  medicineId: string;
  medicineName: string;
  sku: string;
  baseUnit: string;
  supplierCount: number;
  offerCount: number;
  referenceOffer: MarketplaceOfferDto | null;
  latestObservedAt: string | null;
}

export type MarketplaceCatalogResponseDto = PaginatedResponse<MarketplaceCatalogItemDto>;

export interface MarketplaceReferenceSnapshotQueryDto {
  q?: string;
  supplierName?: string;
  productName?: string;
  page?: number;
  limit?: 10 | 25 | 50;
}

export interface MarketplaceReferenceSnapshotRowDto {
  demo?: boolean;
  activeOffer?: { medicineId: string; baseUnit: string; offer: MarketplaceOfferDto };
  sourceRowId: string;
  sourcePage: number;
  productNameRaw: string;
  supplierNameRaw: string;
  offerPriceRaw: string;
  referencePriceRaw: string;
  discountRaw: string;
  packageDisplayRaw: string;
  availabilityRaw: string;
  labelRaw: string;
}

export interface MarketplaceReferenceSnapshotResponseDto extends PaginatedResponse<MarketplaceReferenceSnapshotRowDto> {
  snapshotKey: string;
  source: 'Farmacare';
  capturedAt: string;
  orderable: false;
  suppliers: Array<{ name: string; rowCount: number; demo?: boolean }>;
}

export interface ValidateMarketplaceSelectionRequestDto {
  origin: 'DEFEKTA' | 'MARKETPLACE';
  requirements: Array<{
    medicineId: string;
    requestedBaseQty: number;
  }>;
  selections: Array<{
    offerVersionId: string;
    quantityPacks: number;
  }>;
}

export type MarketplaceSelectionValidationIssueCode =
  | 'OFFER_SUPERSEDED'
  | 'OFFER_EXPIRED'
  | 'SUPPLIER_INACTIVE'
  | 'MEDICINE_NOT_ACTIVE'
  | 'MAPPING_CHANGED'
  | 'BELOW_MIN_ORDER'
  | 'ABOVE_REPORTED_STOCK'
  | 'OUT_OF_STOCK'
  | 'OVER_ALLOCATED'
  | 'OFFER_NOT_FOUND'
  | 'REQUIREMENT_NOT_FOUND'
  | 'DUPLICATE_OFFER'
  | 'DUPLICATE_REQUIREMENT'
  | 'INVALID_QUANTITY'
  | 'TOTAL_TOO_LARGE';

export interface MarketplaceSelectionValidationIssueDto {
  code: MarketplaceSelectionValidationIssueCode;
  message: string;
  offerVersionId?: string;
  currentOfferVersionId?: string | null;
  medicineId?: string;
  quantityPacks?: number;
  minOrderPacks?: number;
  availablePacks?: number | null;
  requestedBaseQty?: number;
  allocatedBaseQty?: number;
  excessBaseQty?: number;
}

export interface ValidateMarketplaceSelectionResponseDto {
  origin: 'DEFEKTA' | 'MARKETPLACE';
  state: 'PARTIAL' | 'COMPLETE';
  readyForSpReview: boolean;
  requirements: Array<{
    medicineId: string;
    baseUnit: string;
    requestedBaseQty: number;
    allocatedBaseQty: number;
    remainingBaseQty: number;
  }>;
  selections: Array<{
    offerVersionId: string;
    supplierId: string;
    medicineId: string;
    quantityPacks: number;
    unitsPerPack: number;
    allocatedBaseQty: number;
    pricePerPack: number;
    subtotal: number;
  }>;
  supplierCount: number;
  subtotal: number;
  warnings: Array<{
    code: 'AVAILABILITY_UNCONFIRMED';
    offerVersionId: string;
    message: string;
  }>;
}

export type MarketplacePurchaseReviewRequestDto =
  | ValidateMarketplaceSelectionRequestDto
  | {
      requestId: string;
      selections: ValidateMarketplaceSelectionRequestDto['selections'];
    };

export interface MarketplacePurchaseReviewItemDto {
  medicineId: string;
  medicineName: string;
  medicineSku: string;
  offerVersionId: string;
  packageLabel: string;
  unitsPerPack: number;
  quantityPacks: number;
  orderedBaseQty: number;
  baseUnit: string;
  pricePerPack: number;
  subtotal: number;
  purchaseOrderItemId?: string;
  receivedPacks?: number;
  remainingPacks?: number;
}

export interface MarketplacePurchaseReviewDraftDto {
  supplierId: string;
  supplierName: string;
  items: MarketplacePurchaseReviewItemDto[];
  subtotal: number;
}

export interface MarketplacePurchaseReviewDto {
  reviewToken: string;
  requestId: string | null;
  origin: 'DEFEKTA' | 'MARKETPLACE';
  drafts: MarketplacePurchaseReviewDraftDto[];
  subtotal: number;
  shippingCost: null;
}

export type MarketplacePurchaseIssueStatus =
  | 'ISSUING'
  | 'ISSUED'
  | 'REVIEW_REQUIRED'
  | 'ISSUE_FAILED';
export type MarketplacePurchaseEmailStatus =
  | 'NOT_APPLICABLE'
  | 'NOT_ATTEMPTED'
  | 'SENDING'
  | 'SENT'
  | 'FAILED'
  | 'DELIVERY_UNKNOWN';
export type MarketplacePurchaseRequestState =
  | 'NOT_ISSUED'
  | 'PARTIALLY_ISSUED'
  | 'ALL_ISSUED';

export interface MarketplacePurchaseRequirementProgressDto {
  medicineId: string;
  medicineName: string;
  medicineSku: string;
  baseUnit: string;
  requestedBaseQty: number;
  orderedBaseQty: number;
  notOrderedBaseQty: number;
  receivedBaseQty: number;
  awaitingReceiptBaseQty: number;
}

export interface MarketplacePurchaseGroupIssueDto {
  code: string;
  message: string;
  retryable: boolean;
  previousOfferVersionId?: string;
  currentOfferVersionId?: string | null;
  previousPricePerPack?: number;
  currentPricePerPack?: number;
}

export interface MarketplacePurchaseRequestGroupDto {
  supplierId: string;
  supplierName: string;
  issueStatus: MarketplacePurchaseIssueStatus;
  purchaseOrderId: string | null;
  spNumber: string | null;
  receiptStatus?: MarketplaceReceiptStatus | null;
  emailStatus: MarketplacePurchaseEmailStatus;
  issue: MarketplacePurchaseGroupIssueDto | null;
  emailIssue: { code: string; retryable: boolean } | null;
  subtotal: number;
  items: MarketplacePurchaseReviewItemDto[];
}

export interface MarketplacePurchaseRequestDto {
  requestId: string;
  origin: 'DEFEKTA' | 'MARKETPLACE';
  state: MarketplacePurchaseRequestState;
  createdAt: string;
  requirements: MarketplacePurchaseRequirementProgressDto[];
  groups: MarketplacePurchaseRequestGroupDto[];
}

export type MarketplaceReceiptStatus =
  | 'NOT_RECEIVED'
  | 'PARTIALLY_RECEIVED'
  | 'COMPLETE';

export interface MarketplacePurchaseOrderReceiptItemDto {
  purchaseOrderItemId: string;
  medicineId: string;
  medicineName: string;
  medicineSku: string;
  baseUnit: string;
  uomUnitName: string;
  multiplierToBase: number;
  orderedQtyInUom: number;
  receivedQtyInUom: number;
  remainingQtyInUom: number;
  orderedBaseQty: number;
  receivedBaseQty: number;
  remainingBaseQty: number;
  orderedPricePerUom: number;
  receivable: boolean;
  blockedReason: string | null;
}

export interface MarketplacePurchaseOrderReceiptContextDto {
  purchaseOrderId: string;
  spNumber: string;
  requestId: string;
  supplier: { id: string; name: string };
  receiptStatus: MarketplaceReceiptStatus;
  items: MarketplacePurchaseOrderReceiptItemDto[];
  receipts: Array<{
    invoiceId: string;
    invoiceNumber: string;
    invoiceDate: string;
    totalAmount: number;
    createdAt: string;
  }>;
}

export interface CreateMarketplaceReceiptItemInputDto {
  purchaseOrderItemId: string;
  batchNumber: string;
  expiryDate: string;
  qtyInUom: number;
  purchasePricePerUom: number;
}

export interface CreateMarketplaceReceiptRequestDto {
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  notes?: string;
  items: CreateMarketplaceReceiptItemInputDto[];
}

export interface MarketplacePurchaseOrderReceiptProgressDto {
  purchaseOrderId: string;
  receiptStatus: MarketplaceReceiptStatus;
  items: Array<{
    purchaseOrderItemId: string;
    orderedBaseQty: number;
    receivedBaseQty: number;
    remainingBaseQty: number;
  }>;
}

export interface MarketplacePurchaseRequestReceiptProgressDto {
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
}

export interface CreateMarketplaceReceiptResponseDto {
  invoice: {
    id: string;
    invoiceNumber: string;
    purchaseOrderId: string;
    totalAmount: number;
    items: Array<{
      purchaseOrderItemId: string;
      batchNumber: string;
      qtyInUom: number;
      multiplierToBase: number;
      receivedBaseQty: number;
      purchasePricePerUom: number;
    }>;
  };
  progressAtPosting: {
    purchaseOrder: MarketplacePurchaseOrderReceiptProgressDto;
    request: MarketplacePurchaseRequestReceiptProgressDto;
  };
  replayed: boolean;
}

export interface IssueMarketplacePurchaseRequestRequestDto {
  reviewToken: string;
}

export type IssueMarketplacePurchaseRequestResponseDto = MarketplacePurchaseRequestDto;

export interface MarketplacePurchaseOrderEmailDeliveryDto {
  status: MarketplacePurchaseEmailStatus;
  issue: { code: string; retryable: boolean } | null;
}

export interface CreateInvoiceItemInputDto {
  medicineId: string;
  batchNumber: string;
  expiryDate: string;
  uomUnitName: string;
  qtyInUom: number;
  purchasePricePerUom: number;
}

export interface CreatePbfInvoiceRequestDto {
  invoiceNumber: string;
  supplierId: string;
  invoiceDate: string;
  dueDate: string;
  notes?: string;
  items: CreateInvoiceItemInputDto[];
}

export interface BatchStockItemDto {
  id: string;
  medicineId: string;
  medicineName: string;
  medicineSku: string;
  baseUnit: string;
  supplierId: string;
  supplierName: string;
  batchNumber: string;
  expiryDate: string;
  daysUntilExpiry: number;
  expiryStatus: BatchExpiryStatus;
  initialStock: number;
  currentStock: number;
  costPricePerBaseUnit?: string;
}

export interface StockCardEntryDto {
  id: string;
  medicineId: string;
  medicineName: string;
  baseUnit: string;
  batchId: string;
  batchNumber: string;
  actorUserId: string;
  actorFullName: string;
  movementType: StockMovementType;
  referenceId: string;
  qtyChange: number;
  balanceAfter: number;
  notes: string | null;
  createdAt: string;
}

// ============================================================================
// 4. POS SALES & ATOMIC FEFO ALLOCATION CONTRACTS (US-04)
// ============================================================================

export interface CartItemInputDto {
  medicineId: string;
  uomUnitName: string;
  qtyInUom: number;
  expectedMultiplierToBase?: number;
  expectedUnitSellingPrice?: number;
}

export interface FefoBatchSliceDto {
  batchId: string;
  batchNumber: string;
  expiryDate: string;
  daysUntilExpiry: number;
  allocatedBaseQty: number;
  availableStockBefore: number;
  remainingStockAfter: number;
}

export interface FefoItemPreviewDto {
  medicineId: string;
  medicineName: string;
  activeIngredient: string;
  uomUnitName: string;
  qtyInUom: number;
  multiplierToBase: number;
  requiredBaseQty: number;
  totalAvailableActiveStock: number;
  isSufficient: boolean;
  shortageBaseQty: number;
  unitSellingPrice: number;
  subtotal: number;
  allocations: FefoBatchSliceDto[];
  substitutes: Array<{
    medicineId: string;
    name: string;
    activeIngredient: string;
    availableActiveStock: number;
    baseUnit: string;
  }>;
}

export interface PreviewFefoRequestDto {
  pricingTier: PricingTier;
  items: CartItemInputDto[];
}

export interface CheckoutSaleRequestDto {
  idempotencyKey?: string;
  expectedTotal?: number;
  pricingTier: PricingTier;
  customerName?: string;
  paymentMethod: PaymentMethod;
  amountPaid: number;
  items: CartItemInputDto[];
}

export interface SaleSummaryDto {
  id: string;
  receiptNumber: string;
  cashierId: string;
  cashierName: string;
  pricingTier: PricingTier;
  customerName: string | null;
  paymentMethod: PaymentMethod;
  totalAmount: number;
  amountPaid: number;
  changeAmount: number;
  createdAt: string;
}

export interface SaleDetailDto extends SaleSummaryDto {
  items: Array<{
    id: string;
    medicineId: string;
    medicineName: string;
    medicineSku: string;
    baseUnit: string;
    uomUnitName: string;
    qtyInUom: number;
    multiplierToBase: number;
    totalBaseQty: number;
    unitSellingPrice: number;
    subtotal: number;
    batchAllocations: Array<{
      id: string;
      batchId: string;
      batchNumber: string;
      expiryDate: string;
      allocatedBaseQty: number;
      unitCostPrice?: string;
    }>;
  }>;
}

// ============================================================================
// 5. PARETO ABC, DEFEKTA, & SP-EL CONTRACTS (US-05 & US-06)
// ============================================================================

export interface ParetoItemAnalyticsDto {
  rank: number;
  medicineId: string;
  sku: string;
  name: string;
  activeIngredient: string;
  baseUnit: string;
  totalQtySoldBase: number;
  totalRevenue: number;
  revenueShareRatio: number;
  cumulativeShareBefore: number;
  cumulativeShareAfter: number;
  paretoClass: ParetoClass;
}

export interface DefektaItemDto {
  medicineId: string;
  sku: string;
  name: string;
  activeIngredient: string;
  baseUnit: string;
  paretoClass: ParetoClass;
  currentActiveStock: number;
  minStockBaseUnit: number;
  soldLast30DaysBase: number;
  avgDailyConsumption: number;
  reorderPointRop: number;
  recommendedOrderQty: number;
  recommendedSupplier: {
    supplierId: string;
    supplierName: string;
    supplierEmail: string;
    lowestCostPerBaseUnit: string;
    lastInvoiceDate: string;
  } | null;
}

export interface CreatePurchaseOrderRequestDto {
  idempotencyKey?: string;
  supplierId: string;
  notes?: string;
  items: Array<{
    medicineId: string;
    orderedBaseQty: number;
    estimatedUnitCost?: string;
  }>;
}

export interface PaginatedResponse<T> {
  items: T[];
  meta: {
    page: number;
    limit: number;
    totalItems: number;
    totalPages: number;
  };
}


export interface DispensingConfigDto {
  mode: 'disabled' | 'fixture' | 'sandbox';
}

export interface PrescriptionLookupDto {
  number: string;
  mode: 'fixture' | 'sandbox';
  patientName: string;
  facilityName: string;
  confirmedAt: string | null;
  items: Array<{
    id: string;
    name: string;
    kfaCode: string | null;
    quantity: number | null;
    unit: string | null;
    alreadyRedeemed: boolean;
  }>;
}
