import { API_ROUTES, type PrescriptionLookupDto, type DispensingConfigDto } from '@shared/api-contracts';
import { apiRequest } from '@/lib/api-client';

export const dispensingsApi = {
  config: (signal: AbortSignal) =>
    apiRequest<DispensingConfigDto>(API_ROUTES.DISPENSINGS.CONFIG, { signal }),
  lookup: (number: string, signal: AbortSignal) =>
    apiRequest<PrescriptionLookupDto>(API_ROUTES.DISPENSINGS.LOOKUP, {
      method: 'POST',
      body: { number },
      signal,
    }),
  confirm: (number: string) =>
    apiRequest<PrescriptionLookupDto>(API_ROUTES.DISPENSINGS.CONFIRM, {
      method: 'POST',
      body: { number, patientConfirmed: true },
    }),
};
