import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, ilike, ne } from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDB } from '../../db';
import { categories } from '../../db/schema';
import { CreateCategoryDto } from './dto/create-category.dto';

export interface CategoryItemDto {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
}

@Injectable()
export class CategoriesService {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  async findAll(): Promise<CategoryItemDto[]> {
    const rows = await this.db
      .select()
      .from(categories)
      .orderBy(asc(categories.name));

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async update(id: string, dto: CreateCategoryDto): Promise<CategoryItemDto> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new NotFoundException('Pembaruan kategori gagal. ID kategori tidak sah. Pilih kategori dari daftar.');
    }
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Pembaruan kategori gagal. Nama hanya berisi spasi. Isi nama kategori.');
    const [duplicate] = await this.db.select({ id: categories.id }).from(categories)
      .where(and(ilike(categories.name, name), ne(categories.id, id))).limit(1);
    if (duplicate) throw new ConflictException('Pembaruan kategori gagal. Nama telah dipakai kategori lain. Gunakan nama berbeda.');
    const [row] = await this.db.update(categories).set({ name, description: dto.description?.trim() || null })
      .where(eq(categories.id, id)).returning();
    if (!row) throw new NotFoundException('Pembaruan kategori gagal. Kategori tidak ditemukan. Segarkan daftar kategori.');
    return { id: row.id, name: row.name, description: row.description, createdAt: row.createdAt.toISOString() };
  }

  async create(dto: CreateCategoryDto): Promise<CategoryItemDto> {
    const trimmedName = dto.name?.trim();
    if (!trimmedName) {
      throw new BadRequestException(
        'Pembuatan kategori obat gagal diproses. Nama kategori yang dikirim hanya berisi spasi kosong (0 karakter bermakna). Silakan masukkan nama kategori yang sah seperti Antibiotik atau Vitamin.',
      );
    }

    const [existing] = await this.db
      .select()
      .from(categories)
      .where(ilike(categories.name, trimmedName))
      .limit(1);

    if (existing) {
      throw new ConflictException(
        `Pembuatan kategori obat gagal karena terjadi duplikasi data. Kategori bernama "${trimmedName}" sudah terdaftar di basis data dengan ID ${existing.id}. Silakan gunakan nama kategori lain atau pilih kategori yang sudah tersedia.`,
      );
    }

    const [inserted] = await this.db
      .insert(categories)
      .values({
        name: trimmedName,
        description: dto.description?.trim() || null,
      })
      .returning();

    return {
      id: inserted.id,
      name: inserted.name,
      description: inserted.description ?? null,
      createdAt: inserted.createdAt.toISOString(),
    };
  }
}
