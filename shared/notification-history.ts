import type { ActiveAlertType } from './api-contracts';

export interface NotificationHistoryItemDto {
  id: string;
  type: ActiveAlertType;
  severity: 'urgent' | 'warning';
  title: string;
  detail: string;
  affectedCount: number;
  href: string;
  occurredAt: string;
  resolvedAt: string | null;
  readAt: string | null;
}

export interface NotificationHistoryResponseDto {
  items: NotificationHistoryItemDto[];
  unreadCount: number;
  limit: number;
}
