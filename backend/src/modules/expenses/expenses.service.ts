import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, lte } from 'drizzle-orm';
import { ExpenseCategory, PaymentMethod } from '@shared/api-contracts';
import { DRIZZLE_DB, DrizzleDB } from '../../db';
import { expenseEntries, users } from '../../db/schema';
import { CreateExpenseDto } from './dto/create-expense.dto';

export interface ExpenseEntryDto {
  id: string;
  expenseDate: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  paymentMethod: PaymentMethod;
  recordedByFullName: string;
}

@Injectable()
export class ExpensesService {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  async findAll(dateFrom: string, dateTo: string): Promise<ExpenseEntryDto[]> {
    this.validatePeriod(dateFrom, dateTo);
    const rows = await this.db
      .select({
        id: expenseEntries.id,
        expenseDate: expenseEntries.expenseDate,
        category: expenseEntries.category,
        description: expenseEntries.description,
        amount: expenseEntries.amount,
        paymentMethod: expenseEntries.paymentMethod,
        recordedByFullName: users.fullName,
      })
      .from(expenseEntries)
      .innerJoin(users, eq(expenseEntries.recordedByUserId, users.id))
      .where(and(gte(expenseEntries.expenseDate, dateFrom), lte(expenseEntries.expenseDate, dateTo)))
      .orderBy(desc(expenseEntries.expenseDate), desc(expenseEntries.createdAt), asc(expenseEntries.description));

    return rows.map((row) => ({ ...row, amount: Number(row.amount) }));
  }

  async create(dto: CreateExpenseDto, userId: string): Promise<ExpenseEntryDto> {
    this.validatePeriod(dto.expenseDate, dto.expenseDate);
    if (!Number.isSafeInteger(dto.amount) || dto.amount <= 0) {
      throw new BadRequestException('Pencatatan biaya gagal. Nominal harus berupa bilangan Rupiah positif yang aman disimpan.');
    }
    const [inserted] = await this.db.insert(expenseEntries).values({
      expenseDate: dto.expenseDate,
      category: dto.category,
      description: dto.description.trim(),
      amount: dto.amount,
      paymentMethod: dto.paymentMethod,
      recordedByUserId: userId,
    }).returning();

    const [recorder] = await this.db.select({ fullName: users.fullName }).from(users).where(eq(users.id, userId)).limit(1);
    return {
      id: inserted.id,
      expenseDate: inserted.expenseDate,
      category: inserted.category,
      description: inserted.description,
      amount: Number(inserted.amount),
      paymentMethod: inserted.paymentMethod,
      recordedByFullName: recorder?.fullName ?? '',
    };
  }

  private validatePeriod(dateFrom: string, dateTo: string): void {
    const isIsoDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
      && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
      && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
    if (!isIsoDate(dateFrom) || !isIsoDate(dateTo) || dateFrom > dateTo) {
      throw new BadRequestException('Filter biaya tidak valid. Gunakan tanggal YYYY-MM-DD yang sah dengan tanggal awal tidak melewati tanggal akhir.');
    }
  }
}
