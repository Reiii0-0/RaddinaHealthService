import {
  API_ROUTES,
  type AuthConfigDto,
  type ActiveAlertsResponseDto,
  type FinancialReportDto,
  type AuthTokenResponseDto,
  type AuthUserDto,
  type CreateExpenseRequestDto,
  type BatchExpiryStatus,
  type BatchStockItemDto,
  type CheckoutSaleRequestDto,
  type SaleDetailDto,
  type SaleSummaryDto,
  type CreateMedicineRequestDto,
  type CreatePbfInvoiceRequestDto,
  type CreateMarketplaceReceiptRequestDto,
  type CreateMarketplaceReceiptResponseDto,
  type MarketplacePurchaseOrderReceiptContextDto,
  type CreatePurchaseOrderRequestDto,
  type ConfirmMarketplaceOfferImportMappingRequestDto,
  type ConfirmMarketplaceOfferImportMappingResponseDto,
  type DefektaItemDto,
  type DrugClassification,
  type FefoItemPreviewDto,
  type LoginRequestDto,
  type MedicineSummaryDto,
  type MarketplaceCatalogResponseDto,
  type MarketplaceReferenceSnapshotQueryDto,
  type MarketplaceReferenceSnapshotResponseDto,
  type MarketplaceDirectoryQueryDto,
  type MarketplaceOfferImportDto,
  type MarketplaceOfferImportPreviewDto,
  type MarketplaceOfferImportRowStatus,
  type MarketplaceOffersResponseDto,
  type MarketplacePurchaseReviewRequestDto,
  type MarketplacePurchaseReviewDto,
  type MarketplacePurchaseRequestDto,
  type IssueMarketplacePurchaseRequestRequestDto,
  type IssueMarketplacePurchaseRequestResponseDto,
  type MarketplacePurchaseOrderEmailDeliveryDto,
  type MarketplacePublicationReviewDto,
  type MarketplaceSupplierDirectoryResponseDto,
  type OutletOverviewDto,
  type PaginatedResponse,
  type ParetoClass,
  type ParetoItemAnalyticsDto,
  type PaymentStatus,
  type PreviewFefoRequestDto,
  type PurchaseOrderStatus,
  type PublishMarketplaceOfferImportRequestDto,
  type PublishMarketplaceOfferImportResponseDto,
  type RegisterRequestDto,
  type StockCardEntryDto,
  type StockMovementType,
  type SupplierDto,
  type UpdateUserRoleSipaRequestDto,
  type ValidateMarketplaceSelectionRequestDto,
  type ValidateMarketplaceSelectionResponseDto,
} from '@shared/api-contracts';
import type { NotificationHistoryResponseDto } from '@shared/notification-history';
import { isWorstCaseMode } from './worst-case-fixtures';
import { useAuthStore } from '@/stores/auth.store';

export { API_ROUTES };

export class ApiError<TDetails = unknown> extends Error {
  public readonly statusCode: number;
  public readonly errorCode: string;
  public readonly details?: TDetails;

  constructor(
    statusCode: number,
    message: string,
    errorCode = 'API_ERROR',
    details?: TDetails,
  ) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.details = details;
  }
}

export interface ApiRequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  params?: Record<string, string | number | boolean | null | undefined>;
  skipAuth?: boolean;
  responseType?: 'blob';
  skipRefresh?: boolean;
}

export interface CategoryDto {
  id: string;
  name: string;
  description: string | null;
  createdAt?: string;
}

export interface PbfInvoiceItemDto {
  id: string;
  invoiceId?: string;
  medicineId: string;
  medicineName?: string;
  medicineSku?: string;
  baseUnit?: string;
  batchId?: string;
  batchNumber: string;
  expiryDate: string;
  uomUnitName: string;
  qtyInUom: number;
  multiplierToBase: number;
  receivedBaseQty: number;
  purchasePricePerUom: number;
  costPricePerBaseUnit: string;
  lineTotal: number | string;
}

export interface PbfInvoiceSummaryDto {
  id: string;
  invoiceNumber: string;
  supplierId: string;
  supplierName?: string;
  supplierCode?: string;
  receivedByUserId?: string;
  receivedByFullName?: string;
  invoiceDate: string;
  dueDate: string;
  totalAmount: number | string;
  scanFilePath: string | null;
  paymentStatus: PaymentStatus;
  notes: string | null;
  createdAt: string;
  items?: PbfInvoiceItemDto[];
}

export type SaleTransactionDto = SaleDetailDto;

export interface PurchaseOrderDto {
  id: string;
  spNumber: string;
  supplierId: string;
  supplierName?: string;
  supplierEmail?: string;
  pharmacistId: string;
  pharmacistFullName?: string;
  pharmacistSipaSnapshot: string;
  status: PurchaseOrderStatus;
  emailSentAt: string | null;
  marketplaceRequestId: string | null;
  emailDelivery: MarketplacePurchaseOrderEmailDeliveryDto | null;
  notes: string | null;
  createdAt: string;
  items?: Array<{
    id?: string;
    medicineId: string;
    medicineName?: string;
    baseUnit?: string;
    orderedBaseQty: number;
    estimatedUnitCost?: string | null;
    marketplaceRequirementId?: string | null;
    offerVersionId?: string | null;
    quantityPacks?: number | null;
    packageLabel?: string | null;
    unitsPerPack?: number | null;
    pricePerPack?: number | null;
  }>;
}

const apiOrigin = import.meta.env.VITE_API_ORIGIN?.replace(/\/+$/u, '') ?? '';

export function apiAssetUrl(path: string) {
  return path.startsWith('/') && !path.startsWith('//') ? `${apiOrigin}${path}` : path;
}

function buildUrlWithParams(
  path: string,
  params?: Record<string, string | number | boolean | null | undefined>,
): string {
  if (!params) {
    return path;
  }
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      searchParams.set(key, String(value));
    }
  }
  const queryString = searchParams.toString();
  if (!queryString) {
    return path;
  }
  return path.includes('?') ? `${path}&${queryString}` : `${path}?${queryString}`;
}

function extractMessageFromErrorPayload(status: number, payload: unknown): {
  message: string;
  errorCode: string;
  details?: unknown;
} {
  if (status === 413) {
    return {
      errorCode: 'PAYLOAD_TOO_LARGE',
      message:
        'Ukuran berkas melebihi batas maksimal server 5 MB (HTTP 413 Payload Too Large). Kompres berkas menjadi di bawah 5 MB lalu unggah kembali.',
      details: payload,
    };
  }

  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const rawCode =
      (typeof obj.errorCode === 'string' && obj.errorCode) ||
      (typeof obj.code === 'string' && obj.code) ||
      (typeof obj.error === 'string' && obj.error) ||
      `HTTP_${status}`;

    if (Array.isArray(obj.message)) {
      return {
        errorCode: rawCode,
        message: obj.message.join('; '),
        details: obj.details ?? obj,
      };
    }

    if (typeof obj.message === 'string' && obj.message.trim().length > 0) {
      return {
        errorCode: rawCode,
        message: obj.message,
        details: obj.details ?? obj,
      };
    }
  }

  if (status === 401) {
    return {
      errorCode: 'UNAUTHORIZED',
      message:
        'Sesi autentikasi berakhir atau kredensial tidak valid (HTTP 401). Silakan masuk kembali untuk melanjutkan pekerjaan.',
    };
  }

  if (status === 403) {
    return {
      errorCode: 'FORBIDDEN',
      message:
        'Akses ditolak karena peran akun atau masa berlaku SIPA tidak memenuhi syarat otorisasi (HTTP 403). Gunakan akun berwenang atau perbarui SIPA melalui Pemilik Sarana.',
    };
  }

  return {
    errorCode: `HTTP_${status}`,
    message: `Permintaan ke server gagal dengan kode status HTTP ${status}. Periksa kembali data masukan lalu coba lagi.`,
  };
}

function unwrapEnvelope<T>(payload: unknown): T {
  if (
    payload &&
    typeof payload === 'object' &&
    'data' in (payload as Record<string, unknown>) &&
    !('items' in (payload as Record<string, unknown>)) &&
    !('accessToken' in (payload as Record<string, unknown>))
  ) {
    const inner = (payload as Record<string, unknown>).data;
    if (inner !== undefined) {
      return inner as T;
    }
  }
  return payload as T;
}

export function normalizePaginated<T>(
  payload: PaginatedResponse<T> | T[] | { data?: T[]; items?: T[]; meta?: PaginatedResponse<T>['meta'] },
  fallbackPage = 1,
  fallbackLimit = 20,
): PaginatedResponse<T> {
  if (Array.isArray(payload)) {
    return {
      items: payload,
      meta: {
        page: fallbackPage,
        limit: fallbackLimit,
        totalItems: payload.length,
        totalPages: Math.max(1, Math.ceil(payload.length / fallbackLimit)),
      },
    };
  }

  if (payload && typeof payload === 'object') {
    const items = Array.isArray(payload.items)
      ? payload.items
      : Array.isArray((payload as { data?: T[] }).data)
        ? ((payload as { data: T[] }).data)
        : [];
    const meta = payload.meta ?? {
      page: fallbackPage,
      limit: fallbackLimit,
      totalItems: items.length,
      totalPages: Math.max(1, Math.ceil(items.length / fallbackLimit)),
    };
    return { items, meta };
  }

  return {
    items: [],
    meta: {
      page: fallbackPage,
      limit: fallbackLimit,
      totalItems: 0,
      totalPages: 1,
    },
  };
}

let activeRefresh: { epoch: number; promise: Promise<string | null> } | null = null;

async function attemptSilentRefresh(
  expectedEpoch: number,
  expectedRefreshToken: string | null,
): Promise<string | null> {
  if (activeRefresh && activeRefresh.epoch === expectedEpoch) {
    return activeRefresh.promise;
  }

  const initialState = useAuthStore.getState();
  if (initialState.sessionEpoch !== expectedEpoch) {
    return null;
  }

  if (
    !expectedRefreshToken ||
    !initialState.refreshToken ||
    initialState.refreshToken !== expectedRefreshToken
  ) {
    if (initialState.sessionEpoch === expectedEpoch && !initialState.refreshToken) {
      initialState.clearSession(expectedEpoch);
    }
    return null;
  }

  let refreshPromise: Promise<string | null> | null = null;
  refreshPromise = (async () => {
    try {
      const response = await fetch(apiAssetUrl(API_ROUTES.AUTH.REFRESH), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${expectedRefreshToken}`,
        },
        body: JSON.stringify({ refreshToken: expectedRefreshToken }),
      });

      const afterFetchState = useAuthStore.getState();
      if (
        afterFetchState.sessionEpoch !== expectedEpoch ||
        afterFetchState.refreshToken !== expectedRefreshToken
      ) {
        return null;
      }

      if (!response.ok) {
        afterFetchState.clearSession(expectedEpoch);
        return null;
      }

      const rawJson: unknown = await response.json();
      const tokenPayload = unwrapEnvelope<Partial<AuthTokenResponseDto>>(rawJson);

      const afterParseState = useAuthStore.getState();
      if (
        afterParseState.sessionEpoch !== expectedEpoch ||
        afterParseState.refreshToken !== expectedRefreshToken
      ) {
        return null;
      }

      if (!tokenPayload?.accessToken) {
        afterParseState.clearSession(expectedEpoch);
        return null;
      }

      const nextUser = tokenPayload.user ?? afterParseState.user;
      if (!nextUser) {
        afterParseState.clearSession(expectedEpoch);
        return null;
      }

      afterParseState.setSession(
        {
          accessToken: tokenPayload.accessToken,
          refreshToken: tokenPayload.refreshToken ?? expectedRefreshToken,
          user: nextUser,
        },
        { preserveEpoch: true, expectedEpoch },
      );
      return tokenPayload.accessToken;
    } catch {
      return null;
    } finally {
      if (activeRefresh?.promise === refreshPromise) {
        activeRefresh = null;
      }
    }
  })();

  activeRefresh = { epoch: expectedEpoch, promise: refreshPromise };
  return refreshPromise;
}

async function fetchResponse(url: string, init: RequestInit, path: string): Promise<Response> {
  try { return await fetch(url, init); }
  catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, path === API_ROUTES.SALES.CHECKOUT
      ? 'Respons pembayaran belum diterima karena koneksi terputus. Periksa riwayat transaksi atau coba lagi dengan upaya pembayaran yang sama.'
      : 'Server tidak dapat dihubungi. Periksa koneksi dan alamat server, lalu coba lagi.', 'NETWORK_ERROR');
  }
}

export async function apiRequest<TResponse = unknown>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<TResponse> {
  const { body, params, skipAuth = false, skipRefresh = false, headers, responseType, ...restInit } = options;
  if (isWorstCaseMode() && restInit.method && restInit.method !== 'GET' && !path.includes('/auth/') && path !== API_ROUTES.SALES.PREVIEW_FEFO) {
    throw new ApiError(403, 'Mode data ekstrem hanya untuk melihat tampilan. Kembali ke data normal sebelum menyimpan perubahan.', 'READ_ONLY_PREVIEW');
  }
  const url = apiAssetUrl(buildUrlWithParams(path, params));

  const authSnapshot = useAuthStore.getState();
  const requestEpoch = authSnapshot.sessionEpoch;
  const expectedRefreshToken = authSnapshot.refreshToken;

  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const requestHeaders = new Headers(headers);

  if (!isFormData && body !== undefined && !requestHeaders.has('Content-Type')) {
    requestHeaders.set('Content-Type', 'application/json');
  }

  if (!skipAuth && !requestHeaders.has('Authorization')) {
    const token = authSnapshot.accessToken;
    if (token) {
      requestHeaders.set('Authorization', `Bearer ${token}`);
    }
  }
  if (!skipAuth && authSnapshot.outletId) requestHeaders.set('X-RHS-Pharmacy', authSnapshot.outletId);

  const serializedBody: BodyInit | undefined =
    body === undefined
      ? undefined
      : isFormData
        ? body
        : typeof body === 'string'
          ? body
          : JSON.stringify(body);

  let response = await fetchResponse(url, {
    ...restInit,
    headers: requestHeaders,
    body: serializedBody,
  }, path);

  if (
    response.status === 401 &&
    !skipAuth &&
    !skipRefresh &&
    path !== API_ROUTES.AUTH.LOGIN &&
    path !== API_ROUTES.AUTH.REGISTER &&
    path !== API_ROUTES.AUTH.REFRESH
  ) {
    if (useAuthStore.getState().sessionEpoch === requestEpoch) {
      const refreshedAccessToken = await attemptSilentRefresh(requestEpoch, expectedRefreshToken);
      if (refreshedAccessToken && useAuthStore.getState().sessionEpoch === requestEpoch) {
        requestHeaders.set('Authorization', `Bearer ${refreshedAccessToken}`);
        response = await fetchResponse(url, {
          ...restInit,
          headers: requestHeaders,
          body: serializedBody,
        }, path);
      }
    }
  }

  if (response.ok && responseType === 'blob') return await response.blob() as TResponse;

  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.includes('application/json');
  const parsedPayload: unknown = isJson
    ? await response.json().catch(() => null)
    : await response.text().catch(() => null);

  if (!response.ok) {
    const { message, errorCode, details } = extractMessageFromErrorPayload(
      response.status,
      parsedPayload,
    );
    throw new ApiError(response.status, message, errorCode, details);
  }

  return unwrapEnvelope<TResponse>(parsedPayload);
}

export const apiClient = {
  get: <TResponse = unknown>(
    path: string,
    params?: Record<string, string | number | boolean | null | undefined>,
    options?: Omit<ApiRequestOptions, 'method' | 'params'>,
  ) => apiRequest<TResponse>(path, { ...options, method: 'GET', params }),

  post: <TResponse = unknown>(
    path: string,
    body?: unknown,
    options?: Omit<ApiRequestOptions, 'method' | 'body'>,
  ) => apiRequest<TResponse>(path, { ...options, method: 'POST', body }),

  put: <TResponse = unknown>(
    path: string,
    body?: unknown,
    options?: Omit<ApiRequestOptions, 'method' | 'body'>,
  ) => apiRequest<TResponse>(path, { ...options, method: 'PUT', body }),

  patch: <TResponse = unknown>(
    path: string,
    body?: unknown,
    options?: Omit<ApiRequestOptions, 'method' | 'body'>,
  ) => apiRequest<TResponse>(path, { ...options, method: 'PATCH', body }),

  delete: <TResponse = unknown>(
    path: string,
    options?: Omit<ApiRequestOptions, 'method'>,
  ) => apiRequest<TResponse>(path, { ...options, method: 'DELETE' }),

  upload: <TResponse = unknown>(
    path: string,
    file: File,
    fieldName = 'file',
    extraFields?: Record<string, string>,
  ) => {
    const formData = new FormData();
    formData.append(fieldName, file);
    if (extraFields) {
      for (const [k, v] of Object.entries(extraFields)) {
        formData.append(k, v);
      }
    }
    return apiRequest<TResponse>(path, {
      method: 'POST',
      body: formData,
    });
  },
};

export const authApi = {
  getConfig: () =>
    apiClient.get<AuthConfigDto>(API_ROUTES.AUTH.CONFIG, undefined, { skipAuth: true }),
  login: (dto: LoginRequestDto) =>
    apiClient.post<AuthTokenResponseDto>(API_ROUTES.AUTH.LOGIN, dto, { skipAuth: true }),
  register: (dto: RegisterRequestDto) =>
    apiClient.post<AuthTokenResponseDto | AuthUserDto>(API_ROUTES.AUTH.REGISTER, dto, {
      skipAuth: true,
    }),
  getStaffInvitation: (token: string) =>
    apiClient.get<import('@shared/api-contracts').StaffInvitationDetailsDto>(
      API_ROUTES.AUTH.STAFF_INVITATION(token),
      undefined,
      { skipAuth: true },
    ),
  acceptStaffInvitation: (token: string, password: string) =>
    apiClient.post<AuthTokenResponseDto>(
      API_ROUTES.AUTH.ACCEPT_STAFF_INVITATION(token),
      { password },
      { skipAuth: true },
    ),
  refresh: (refreshToken: string) =>
    apiClient.post<AuthTokenResponseDto>(
      API_ROUTES.AUTH.REFRESH,
      { refreshToken },
      { skipRefresh: true },
    ),
  logout: () => apiClient.post<{ message?: string }>(API_ROUTES.AUTH.LOGOUT),
  me: () => apiClient.get<AuthUserDto>(API_ROUTES.AUTH.ME),
};

export const usersApi = {
  list: async () => {
    const res = await apiClient.get<AuthUserDto[] | PaginatedResponse<AuthUserDto>>(
      API_ROUTES.USERS.LIST,
    );
    return Array.isArray(res) ? res : res.items ?? [];
  },
  updateRoleSipa: (id: string, dto: UpdateUserRoleSipaRequestDto) =>
    apiClient.patch<AuthUserDto>(API_ROUTES.USERS.UPDATE_ROLE_SIPA(id), dto),
};

export const outletsApi = {
  list: () => apiClient.get<import('@shared/api-contracts').OutletListDto>(API_ROUTES.OUTLETS.LIST),
  overview: (params: { outletId?: string; dateFrom: string; dateTo: string }, signal: AbortSignal) =>
    apiRequest<OutletOverviewDto>(API_ROUTES.OUTLETS.OVERVIEW, { params, signal }),
  create: (name: string) => apiClient.post<{ id: string; name: string }>(API_ROUTES.OUTLETS.CREATE, { name }),
  createStaff: (id: string, data: import('@shared/api-contracts').CreateOutletStaffDto) =>
    apiClient.post<{ id: string }>(API_ROUTES.OUTLETS.CREATE_STAFF(id), data),
  inviteStaff: (id: string, data: import('@shared/api-contracts').CreateStaffInvitationDto) =>
    apiClient.post<import('@shared/api-contracts').StaffInvitationCreatedDto>(
      API_ROUTES.OUTLETS.CREATE_STAFF_INVITATION(id),
      data,
    ),
};

export const categoriesApi = {
  list: async (): Promise<CategoryDto[]> => {
    const res = await apiClient.get<CategoryDto[] | PaginatedResponse<CategoryDto>>(
      API_ROUTES.CATEGORIES.LIST,
    );
    return Array.isArray(res) ? res : res.items ?? [];
  },
  create: (dto: { name: string; description?: string }) =>
    apiClient.post<CategoryDto>(API_ROUTES.CATEGORIES.CREATE, dto),
  update: (id: string, dto: {name: string; description?: string}) =>
    apiClient.patch<CategoryDto>(API_ROUTES.CATEGORIES.UPDATE(id), dto),
};

export interface MedicineFilterParams {
  search?: string;
  activeIngredient?: string;
  categoryId?: string;
  classification?: DrugClassification | '';
  paretoClass?: ParetoClass | '';
  page?: number;
  limit?: number;
  stockStatus?: 'ALL' | 'LOW' | 'EMPTY' | 'NEAR_ED';
}

export const medicinesApi = {
  list: async (params?: MedicineFilterParams): Promise<PaginatedResponse<MedicineSummaryDto>> => {
    const res = await apiClient.get<
      PaginatedResponse<MedicineSummaryDto> | MedicineSummaryDto[]
    >(API_ROUTES.MEDICINES.LIST, params as Record<string, string | number | undefined>);
    return normalizePaginated(res, params?.page ?? 1, params?.limit ?? 20);
  },
  detail: (id: string, signal?: AbortSignal) =>
    apiClient.get<MedicineSummaryDto>(API_ROUTES.MEDICINES.DETAIL(id), undefined, { signal }),
  create: (dto: CreateMedicineRequestDto) =>
    apiClient.post<MedicineSummaryDto>(API_ROUTES.MEDICINES.CREATE, dto),
  update: (id: string, dto: Partial<CreateMedicineRequestDto>) =>
    apiClient.patch<MedicineSummaryDto>(API_ROUTES.MEDICINES.UPDATE(id), dto),
  remove: (id: string) =>
    apiClient.delete<{ id: string; mode: 'SOFT_DEACTIVATE' | 'HARD_DELETE' }>(
      API_ROUTES.MEDICINES.DELETE(id),
    ),
  uploadImage: (id: string, file: File) =>
    apiClient.upload<MedicineSummaryDto | { imagePath: string }>(
      API_ROUTES.MEDICINES.UPLOAD_IMAGE(id),
      file,
      'file',
    ),
};

export const suppliersApi = {
  list: async (params?: { search?: string; page?: number; limit?: number }, signal?: AbortSignal): Promise<SupplierDto[]> => {
    const res = await apiClient.get<SupplierDto[] | PaginatedResponse<SupplierDto>>(
      API_ROUTES.SUPPLIERS.LIST,
      params,
      { signal },
    );
    return Array.isArray(res) ? res : res.items ?? [];
  },
  create: (dto: Omit<SupplierDto, 'id' | 'isActive'>) =>
    apiClient.post<SupplierDto>(API_ROUTES.SUPPLIERS.CREATE, dto),
  update: (id: string, dto: Partial<Omit<SupplierDto, 'id'>>) =>
    apiClient.patch<SupplierDto>(API_ROUTES.SUPPLIERS.UPDATE(id), dto),
};

export const invoicesApi = {
  list: async (params?: {
    supplierId?: string;
    paymentStatus?: PaymentStatus | '';
    page?: number;
    limit?: number;
  }): Promise<PaginatedResponse<PbfInvoiceSummaryDto>> => {
    const res = await apiClient.get<
      PaginatedResponse<PbfInvoiceSummaryDto> | PbfInvoiceSummaryDto[]
    >(API_ROUTES.INVOICES.LIST, params);
    return normalizePaginated(res, params?.page ?? 1, params?.limit ?? 20);
  },
  detail: (id: string) => apiClient.get<PbfInvoiceSummaryDto>(API_ROUTES.INVOICES.DETAIL(id)),
  create: (dto: CreatePbfInvoiceRequestDto) =>
    apiClient.post<PbfInvoiceSummaryDto>(API_ROUTES.INVOICES.CREATE, dto),
  marketplaceReceiptContext: (purchaseOrderId: string, signal?: AbortSignal) =>
    apiClient.get<MarketplacePurchaseOrderReceiptContextDto>(
      API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPT_CONTEXT(purchaseOrderId),
      undefined,
      { signal },
    ),
  createMarketplaceReceipt: (
    purchaseOrderId: string,
    idempotencyKey: string,
    dto: CreateMarketplaceReceiptRequestDto,
  ) => apiClient.post<CreateMarketplaceReceiptResponseDto>(
    API_ROUTES.PROCUREMENT.PURCHASE_ORDER_RECEIPTS(purchaseOrderId),
    dto,
    { headers: { 'Idempotency-Key': idempotencyKey } },
  ),
  uploadScan: (id: string, file: File) =>
    apiClient.upload<PbfInvoiceSummaryDto | { scanFilePath: string }>(
      API_ROUTES.INVOICES.UPLOAD_SCAN(id),
      file,
      'file',
    ),
  fetchScanBlob: async (invoiceId: string): Promise<{ blobUrl: string; contentType: string }> => {
    const path = API_ROUTES.INVOICES.VIEW_SCAN(invoiceId);
    const authSnapshot = useAuthStore.getState();
    const requestEpoch = authSnapshot.sessionEpoch;
    const expectedRefreshToken = authSnapshot.refreshToken;
    const requestHeaders = new Headers();
    if (authSnapshot.outletId) requestHeaders.set('X-RHS-Pharmacy', authSnapshot.outletId);
    if (authSnapshot.accessToken) {
      requestHeaders.set('Authorization', `Bearer ${authSnapshot.accessToken}`);
    }

    let response = await fetchResponse(path, { method: 'GET', headers: requestHeaders }, path);

    if (response.status === 401 && useAuthStore.getState().sessionEpoch === requestEpoch) {
      const refreshedAccessToken = await attemptSilentRefresh(requestEpoch, expectedRefreshToken);
      if (refreshedAccessToken && useAuthStore.getState().sessionEpoch === requestEpoch) {
        requestHeaders.set('Authorization', `Bearer ${refreshedAccessToken}`);
        response = await fetchResponse(path, { method: 'GET', headers: requestHeaders }, path);
      }
    }

    if (!response.ok) {
      const contentType = response.headers.get('content-type') ?? '';
      const parsedPayload: unknown = contentType.includes('application/json')
        ? await response.json().catch(() => null)
        : await response.text().catch(() => null);
      const extracted = extractMessageFromErrorPayload(response.status, parsedPayload);

      if (response.status === 403) {
        const hasServerMsg =
          parsedPayload &&
          typeof parsedPayload === 'object' &&
          typeof (parsedPayload as Record<string, unknown>).message === 'string';
        throw new ApiError(
          403,
          hasServerMsg
            ? extracted.message
            : 'Akses pindai faktur dibatasi (HTTP 403). Hanya Apoteker dan Pemilik apotek yang berizin membuka berkas ini.',
          extracted.errorCode,
          extracted.details,
        );
      }

      if (response.status === 404) {
        const hasServerMsg =
          parsedPayload &&
          typeof parsedPayload === 'object' &&
          typeof (parsedPayload as Record<string, unknown>).message === 'string';
        throw new ApiError(
          404,
          hasServerMsg
            ? extracted.message
            : 'Berkas pindai faktur tidak ditemukan di server (HTTP 404). Unggah ulang pindai dari detail faktur.',
          extracted.errorCode,
          extracted.details,
        );
      }

      throw new ApiError(response.status, extracted.message, extracted.errorCode, extracted.details);
    }

    const blob = await response.blob();
    const contentType = response.headers.get('content-type') || blob.type || 'application/octet-stream';
    const blobUrl = URL.createObjectURL(blob);
    return { blobUrl, contentType };
  },
};

export const marketplaceApi = {
  listReferenceSnapshot: (params: MarketplaceReferenceSnapshotQueryDto, signal?: AbortSignal) =>
    apiClient.get<MarketplaceReferenceSnapshotResponseDto>(
      API_ROUTES.MARKETPLACE.REFERENCE_SNAPSHOT,
      { ...params },
      { signal },
    ),
  listSuppliers: (params: MarketplaceDirectoryQueryDto, signal?: AbortSignal) =>
    apiClient.get<MarketplaceSupplierDirectoryResponseDto>(
      API_ROUTES.MARKETPLACE.SUPPLIER_DIRECTORY,
      { ...params },
      { signal },
    ),
  listCatalog: (params: MarketplaceDirectoryQueryDto, signal?: AbortSignal) =>
    apiClient.get<MarketplaceCatalogResponseDto>(
      API_ROUTES.MARKETPLACE.CATALOG,
      { ...params },
      { signal },
    ),
  uploadOfferImport: (supplierId: string, file: File) =>
    apiClient.upload<MarketplaceOfferImportDto>(
      API_ROUTES.MARKETPLACE.OFFER_IMPORTS,
      file,
      'file',
      { supplierId },
    ),
  offerImportPreview: (
    id: string,
    params?: { page?: number; limit?: number; status?: MarketplaceOfferImportRowStatus },
  ) =>
    apiClient.get<MarketplaceOfferImportPreviewDto>(
      API_ROUTES.MARKETPLACE.OFFER_IMPORT_PREVIEW(id),
      params,
    ),
  confirmOfferImportRowMapping: (
    importId: string,
    rowId: string,
    dto: ConfirmMarketplaceOfferImportMappingRequestDto,
  ) =>
    apiClient.put<ConfirmMarketplaceOfferImportMappingResponseDto>(
      API_ROUTES.MARKETPLACE.OFFER_IMPORT_ROW_MAPPING(importId, rowId),
      dto,
    ),
  publicationReview: (importId: string, signal?: AbortSignal) =>
    apiClient.get<MarketplacePublicationReviewDto>(
      API_ROUTES.MARKETPLACE.OFFER_IMPORT_PUBLICATION_REVIEW(importId),
      undefined,
      { signal },
    ),
  publishOfferImport: (
    importId: string,
    dto: PublishMarketplaceOfferImportRequestDto,
    idempotencyKey: string,
  ) =>
    apiClient.post<PublishMarketplaceOfferImportResponseDto>(
      API_ROUTES.MARKETPLACE.PUBLISH_OFFER_IMPORT(importId),
      dto,
      { headers: { 'Idempotency-Key': idempotencyKey } },
    ),
  listOffers: (medicineId: string, signal?: AbortSignal) =>
    apiClient.get<MarketplaceOffersResponseDto>(
      API_ROUTES.MARKETPLACE.OFFERS,
      { medicineId },
      { signal },
    ),
  validateSelection: (dto: ValidateMarketplaceSelectionRequestDto) =>
    apiClient.post<ValidateMarketplaceSelectionResponseDto>(
      API_ROUTES.MARKETPLACE.VALIDATE_SELECTION,
      dto,
    ),
  createPurchaseReview: (dto: MarketplacePurchaseReviewRequestDto) =>
    apiClient.post<MarketplacePurchaseReviewDto>(
      API_ROUTES.MARKETPLACE.REVIEW_PURCHASE_REQUEST,
      dto,
    ),
  getPurchaseReview: (token: string, signal?: AbortSignal) =>
    apiClient.get<MarketplacePurchaseReviewDto>(API_ROUTES.MARKETPLACE.PURCHASE_REQUEST_REVIEW(token), undefined, { signal }),
  issuePurchaseRequest: (dto: IssueMarketplacePurchaseRequestRequestDto, idempotencyKey: string) =>
    apiClient.post<IssueMarketplacePurchaseRequestResponseDto>(
      API_ROUTES.MARKETPLACE.ISSUE_PURCHASE_REQUEST,
      dto,
      { headers: { 'Idempotency-Key': idempotencyKey } },
    ),
  listPurchaseRequests: (signal?: AbortSignal) =>
    apiClient.get<MarketplacePurchaseRequestDto[]>(API_ROUTES.MARKETPLACE.PURCHASE_REQUESTS, undefined, { signal }),
  getPurchaseRequest: (requestId: string, signal?: AbortSignal) =>
    apiClient.get<MarketplacePurchaseRequestDto>(API_ROUTES.MARKETPLACE.PURCHASE_REQUEST_DETAIL(requestId), undefined, { signal }),
};

export const inventoryApi = {
  listBatches: async (params?: {
    medicineId?: string;
    status?: BatchExpiryStatus | '';
    expiryStatus?: BatchExpiryStatus | '';
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResponse<BatchStockItemDto>> => {
    const queryParams = {
      ...params,
      status: params?.status || params?.expiryStatus || undefined,
      expiryStatus: params?.expiryStatus || params?.status || undefined,
    };
    const res = await apiClient.get<
      PaginatedResponse<BatchStockItemDto> | BatchStockItemDto[]
    >(API_ROUTES.INVENTORY.BATCHES, queryParams);
    return normalizePaginated(res, params?.page ?? 1, params?.limit ?? 50);
  },
  listStockCards: async (params?: {
    medicineId?: string;
    batchId?: string;
    movementType?: StockMovementType | '';
    search?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResponse<StockCardEntryDto>> => {
    const res = await apiClient.get<
      PaginatedResponse<StockCardEntryDto> | StockCardEntryDto[]
    >(API_ROUTES.INVENTORY.STOCK_CARDS, params);
    return normalizePaginated(res, params?.page ?? 1, params?.limit ?? 30);
  },
};

export const salesApi = {
  previewFefo: (dto: PreviewFefoRequestDto) =>
    apiClient.post<
      | { items: FefoItemPreviewDto[]; totalAmount?: number; allSufficient?: boolean }
      | FefoItemPreviewDto[]
    >(API_ROUTES.SALES.PREVIEW_FEFO, dto),
  checkout: (dto: CheckoutSaleRequestDto) =>
    apiClient.post<SaleTransactionDto>(API_ROUTES.SALES.CHECKOUT, dto),
  list: async (params?: { page?: number; limit?: number }) => {
    const res = await apiClient.get<
      PaginatedResponse<SaleSummaryDto> | SaleSummaryDto[]
    >(API_ROUTES.SALES.LIST, params);
    return normalizePaginated(res, params?.page ?? 1, params?.limit ?? 20);
  },
  detail: (id: string) => apiClient.get<SaleTransactionDto>(API_ROUTES.SALES.DETAIL(id)),
};

export const analyticsApi = {
  getFinancialReport: (params: { dateFrom: string; dateTo: string }) =>
    apiClient.get<FinancialReportDto>(API_ROUTES.ANALYTICS.FINANCIAL_REPORT, params),
  getPareto: async (params?: { days?: number }) => {
    const res = await apiClient.get<
      | ParetoItemAnalyticsDto[]
      | { items: ParetoItemAnalyticsDto[]; totalRevenue?: number; periodDays?: number }
    >(API_ROUTES.ANALYTICS.PARETO, params);
    return Array.isArray(res) ? res : res.items ?? [];
  },
  recalculatePareto: (body?: { days?: number }) =>
    apiClient.post<
      | ParetoItemAnalyticsDto[]
      | { items: ParetoItemAnalyticsDto[]; updatedCount?: number; totalRevenue?: number }
    >(API_ROUTES.ANALYTICS.RECALCULATE_PARETO, {}, { params: { days: body?.days ?? 90 } }),
};

export const expensesApi = {
  list: (params: { dateFrom: string; dateTo: string }) =>
    apiClient.get<FinancialReportDto['expenses']>(API_ROUTES.EXPENSES.LIST, params),
  create: (dto: CreateExpenseRequestDto) =>
    apiClient.post<FinancialReportDto['expenses'][number]>(API_ROUTES.EXPENSES.CREATE, dto),
};

export const procurementApi = {
  getDefekta: async (signal?: AbortSignal) => {
    const res = await apiClient.get<DefektaItemDto[] | { items: DefektaItemDto[] }>(
      API_ROUTES.PROCUREMENT.DEFEKTA,
      undefined,
      { signal },
    );
    return Array.isArray(res) ? res : res.items ?? [];
  },
  listPurchaseOrders: async (params?: { page?: number; limit?: number }) => {
    const res = await apiClient.get<
      PaginatedResponse<PurchaseOrderDto> | PurchaseOrderDto[]
    >(API_ROUTES.PROCUREMENT.PURCHASE_ORDERS, params);
    return normalizePaginated(res, params?.page ?? 1, params?.limit ?? 20);
  },
  retryEmail: (id: string, idempotencyKey?: string) => apiClient.post<PurchaseOrderDto>(
    API_ROUTES.PROCUREMENT.RESEND_PURCHASE_ORDER(id),
    {},
    idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined,
  ),
  createPurchaseOrder: (dto: CreatePurchaseOrderRequestDto) =>
    apiClient.post<PurchaseOrderDto>(API_ROUTES.PROCUREMENT.PURCHASE_ORDERS, {
      ...dto,
      ...(dto.idempotencyKey ? { idempotencyKey: dto.idempotencyKey } : {}),
    }),
};

export const notificationsApi = {
  active: () => apiClient.get<ActiveAlertsResponseDto>(API_ROUTES.NOTIFICATIONS.ACTIVE),
  history: () => apiClient.get<NotificationHistoryResponseDto>(API_ROUTES.NOTIFICATIONS.HISTORY),
  markRead: (id: string) =>
    apiClient.post<{ id: string; readAt: string }>(API_ROUTES.NOTIFICATIONS.MARK_HISTORY_READ(id)),
  sendNearExpiryDigest: (body?: { recipientEmail?: string; thresholdDays?: number }) =>
    apiClient.post<{ sent?: boolean; message?: string; batchCount?: number }>(
      API_ROUTES.NOTIFICATIONS.NEAR_EXPIRY_DIGEST,
      body ?? {},
    ),
};
