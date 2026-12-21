import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import dotenv from 'dotenv';
import pg from 'pg';

const config = dotenv.parse(await readFile(new URL('../.env.apotek-tes.local', import.meta.url)));
const url = new URL(config.DATABASE_URL);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.pathname !== '/rhs_apotek_tes') {
  throw new Error('Seed hanya tersedia untuk PostgreSQL lokal rhs_apotek_tes.');
}
const client = new pg.Client({ connectionString: url.href });
const now = new Date();
const expiry = new Date('2099-12-31T00:00:00Z');
const medicines = [
  ['PAR', 'Parasetamol 500 mg Demo', 'Parasetamol', 100],
  ['VIT', 'Vitamin C 100 mg Demo', 'Vitamin C', 50],
  ['ZIN', 'Zink 20 mg Demo', 'Zink', 30],
];
const suppliers = [
  ['A', 'PBF Demo Sumber Sintetis', [[0, 21000, 64], [1, 18500, 40]]],
  ['B', 'PBF Demo Nusantara Sintetis', [[0, 22500, 52], [2, 27000, 28]]],
];
const query = (sql, args) => client.query(sql, args);
const first = async (sql, args) => (await query(sql, args)).rows[0];

await client.connect();
try {
  await query('begin');
  await query("select pg_advisory_xact_lock(hashtext('rhs-order-demo-v1'))");
  const { rows: outlets } = await query("select id, owner_id from public.pharmacies where name = 'Apotek Tes'");
  const outlet = outlets[0];
  if (outlets.length !== 1 || !/^[0-9a-f-]{36}$/.test(outlet.id)) throw new Error('Apotek Tes harus terdaftar tepat satu kali.');
  await query('select set_config($1,$2,true)', ['search_path', 'outlet_' + outlet.id.replaceAll('-', '')]);
  const actor = outlet.owner_id;
  const category = await first("insert into categories(name) values ('Katalog Demo RHS') on conflict(name) do update set name=excluded.name returning id");
  const catalog = [];
  for (const [code, name, ingredient, units] of medicines) {
    const sku = 'RHS-DEMO-' + code;
    const medicine = await first('insert into medicines(sku,name,category_id,active_ingredient,base_unit) values($1,$2,$3,$4,$5) on conflict(sku) do update set sku=excluded.sku returning id,name,sku', [sku, name, category.id, ingredient, 'tablet']);
    for (const [unit, multiplier, price] of [['tablet', 1, 500], ['kotak', units, units * 500]]) {
      await query('insert into medicine_uom_conversions(medicine_id,unit_name,multiplier_to_base,selling_price_regular,selling_price_partner) values($1,$2,$3,$4,$4) on conflict(medicine_id,unit_name) do nothing', [medicine.id, unit, multiplier, price]);
    }
    catalog.push({ ...medicine, code, units });
  }

  for (const [code, name, entries] of suppliers) {
    const supplier = await first("insert into suppliers(code,name,email,phone,izin_pbf_no,address) values($1,$2,$3,'000000000','SIMULASI','Alamat simulasi') on conflict(code) do update set code=excluded.code returning id,name,email", ['RHS-DEMO-' + code, name, 'demo-' + code.toLowerCase() + '@example.invalid']);
    if (supplier.name !== name || !supplier.email.endsWith('@example.invalid')) throw new Error('Kode PBF demo sudah dipakai.');
    const hash = createHash('sha256').update('rhs-order-demo-v1:' + code).digest('hex');
    const batch = await first("insert into marketplace_offer_imports(supplier_id,uploaded_by_user_id,file_name,file_sha256,file_size_bytes,total_rows,valid_unmapped_rows,invalid_rows) values($1,$2,'order-demo.csv',$3,1,$4,0,0) on conflict(supplier_id,file_sha256) do update set file_sha256=excluded.file_sha256 returning id", [supplier.id, actor, hash, entries.length]);
    const publicationId = randomUUID();
    const publication = await first("insert into supplier_offer_publications(id,import_id,idempotency_key,request_hash,published_by_user_id,result,published_at) values($1,$2,'rhs-order-demo-v1',$3,$4,$5,$6) on conflict(import_id,idempotency_key) do update set idempotency_key=excluded.idempotency_key returning id, published_at", [publicationId, batch.id, hash, actor, { publicationId, importId: batch.id, publishedAt: now.toISOString(), published: [], excludedRowIds: [] }, now]);
    const publishedRows = [];
    for (const [index, price, stock] of entries) {
      const m = catalog[index];
      const sku = 'RHS-DEMO-' + code + '-' + m.code;
      const row = await first("insert into marketplace_offer_import_rows(import_id,source_line,status,raw_cells,issues) values($1,$2,'MAPPED','{}','[]') on conflict(import_id,source_line) do update set source_line=excluded.source_line returning id", [batch.id, index + 2]);
      const item = await first("insert into supplier_products(supplier_id,supplier_sku,package_label,units_per_pack,observed_at,medicine_id,catalog_unit_name_key,base_unit,multiplier_to_base,mapping_revision,confirmed_by_user_id) values($1,$2,'kotak',$3,$4,$5,'kotak','tablet',$3,1,$6) on conflict(supplier_id,supplier_sku) do update set supplier_sku=excluded.supplier_sku returning id", [supplier.id, sku, m.units, now, m.id, actor]);
      const version = await first("insert into supplier_offer_versions(publication_id,import_id,import_row_id,supplier_id,supplier_product_id,supplier_sku,product_name,medicine_id,medicine_sku,medicine_name,package_label,units_per_pack,price_per_pack,min_order_packs,available_packs,observed_at,valid_until,estimated_delivery_days,catalog_unit_name,base_unit,multiplier_to_base,mapping_revision,mapping_confirmed_by_user_id,mapping_confirmed_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$7,'kotak',$10,$11,1,$12,$13,$14,2,'kotak','tablet',$10,1,$15,$13) on conflict(import_row_id) do update set import_row_id=excluded.import_row_id returning id", [publication.id, batch.id, row.id, supplier.id, item.id, sku, m.name, m.id, m.sku, m.units, price, stock, now, expiry, actor]);
      publishedRows.push({ rowId: row.id, offerVersionId: version.id, effectAtPublication: 'CURRENT' });
      await query("insert into marketplace_reference_snapshot_rows(snapshot_key,source_row_id,source_page,product_name_raw,supplier_name_raw,offer_price_raw,reference_price_raw,discount_raw,package_display_raw,availability_raw,label_raw,captured_at) values('rhs-order-demo-v1',$1,1,$2,$3,$4,'-','-',$5,'Tersedia','Demo',$6) on conflict(snapshot_key,source_row_id) do nothing", [sku, m.name, name, 'Rp' + price.toLocaleString('id-ID'), m.units + ' tablet / kotak', now]);
    }
    await query('update supplier_offer_publications set result=$1 where id=$2', [{ publicationId: publication.id, importId: batch.id, publishedAt: publication.published_at.toISOString(), published: publishedRows, excludedRowIds: [] }, publication.id]);
  }
  await query('commit');
  console.log('Apotek Tes: 2 PBF, 3 obat, 4 pilihan demo.');
} catch (error) {
  await query('rollback');
  throw error;
} finally {
  await client.end();
}
