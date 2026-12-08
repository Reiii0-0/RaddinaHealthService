import { BadRequestException, Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { addJakartaDaysIso, JwtAuthGuard, JwtUserPayload, Roles, RolesGuard, toJakartaDateIso } from '../../common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CreateExpenseDto } from './dto/create-expense.dto';
import { ExpenseEntryDto, ExpensesService } from './expenses.service';

@Controller('api/v1/expenses')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('OWNER', 'PHARMACIST')
export class ExpensesController {
  constructor(private readonly expensesService: ExpensesService) {}

  @Get()
  async findAll(
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ): Promise<ExpenseEntryDto[]> {
    if ((dateFrom && !dateTo) || (!dateFrom && dateTo)) {
      throw new BadRequestException('Filter biaya memerlukan dateFrom dan dateTo sekaligus.');
    }
    const end = dateTo ?? toJakartaDateIso();
    const start = dateFrom ?? addJakartaDaysIso(-29);
    const spanDays = Math.floor((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
    if (spanDays > 366) {
      throw new BadRequestException('Rentang biaya maksimal 366 hari. Pilih periode yang lebih pendek.');
    }
    return this.expensesService.findAll(start, end);
  }

  @Post()
  async create(
    @Body() dto: CreateExpenseDto,
    @CurrentUser() user: JwtUserPayload,
  ): Promise<ExpenseEntryDto> {
    return this.expensesService.create(dto, user.id);
  }
}
