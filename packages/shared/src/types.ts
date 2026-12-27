import type {
  CurrencyCode,
  DateFormatOption,
  ErrorCode,
  Permission,
  RoleName,
  TransactionType,
} from './constants.js';

export interface ApiErrorDetail {
  field: string;
  issue: string;
}

/**
 * Standard error response matching SRS Appendix B.
 */
export interface ApiErrorResponse {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
    details?: ApiErrorDetail[];
  };
}

export interface PaginationMetadata {
  limit: number;
  nextCursor: string | null;
  hasMore: boolean;
  page?: number;
  total?: number;
}

export interface PaginatedResponse<T> {
  items: T[];
  pagination: PaginationMetadata;
}

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: RoleName;
  permissions: readonly Permission[];
  status: 'active' | 'disabled';
  preferredCurrency: CurrencyCode;
  timezone: string;
  dateFormat: DateFormatOption;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryDto {
  id: string;
  userId: string | null;
  isSystem: boolean;
  name: string;
  type: TransactionType;
  color: string;
  icon: string;
  createdAt: string;
}

export interface TransactionDto {
  id: string;
  userId: string;
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  categoryIcon: string;
  type: TransactionType;
  amount: string;
  currency: CurrencyCode;
  description: string;
  transactionDate: string;
  createdAt: string;
  updatedAt: string;
}

export type BudgetStatus = 'ok' | 'warning' | 'exceeded';

export interface BudgetDto {
  id: string;
  userId: string;
  categoryId: string | null;
  categoryName: string | null;
  categoryColor: string | null;
  amountLimit: string;
  spentAmount: string;
  remainingAmount: string;
  percentUsed: number;
  status: BudgetStatus;
  currency: CurrencyCode;
  periodStart: string;
  periodEnd: string;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryBreakdownItem {
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  type: TransactionType;
  totalAmount: string;
  transactionCount: number;
  percentageOfType: number;
}

export interface TrendPoint {
  date: string;
  income: string;
  expense: string;
  net: string;
}

export interface DashboardSummaryDto {
  dateFrom: string;
  dateTo: string;
  currency: CurrencyCode;
  totals: {
    income: string;
    expense: string;
    net: string;
    transactionCount: number;
  };
  categoryBreakdown: CategoryBreakdownItem[];
  trends: TrendPoint[];
  budgetHealth: {
    activeCount: number;
    warningCount: number;
    exceededCount: number;
  };
}

export interface SessionInfoDto {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export interface AuditEventDto {
  id: string;
  actorUserId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  requestId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ExportJobDto {
  id: string;
  userId: string;
  status: 'queued' | 'processing' | 'completed' | 'failed' | 'dlq';
  format: 'csv' | 'json';
  filters: Record<string, unknown>;
  attempts: number;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}
