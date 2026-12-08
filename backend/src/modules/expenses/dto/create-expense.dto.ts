import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { CreateExpenseRequestDto, ExpenseCategory, PaymentMethod } from '@shared/api-contracts';

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'RENT', 'UTILITIES', 'SALARY', 'SUPPLIES', 'TRANSPORT', 'MAINTENANCE', 'TAX', 'OTHER',
];
const PAYMENT_METHODS: PaymentMethod[] = ['CASH', 'QRIS', 'DEBIT'];

export class CreateExpenseDto implements CreateExpenseRequestDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  expenseDate!: string;

  @IsIn(EXPENSE_CATEGORIES)
  category!: ExpenseCategory;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  description!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  amount!: number;

  @IsIn(PAYMENT_METHODS)
  paymentMethod!: PaymentMethod;
}
