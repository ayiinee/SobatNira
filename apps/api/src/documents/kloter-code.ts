import { PoolClient } from 'pg';
import { Field, Issue, Note } from './contracts';
import { codeKey, jakartaDay, Queryable } from './kloter-links';

export type Kloter = { code: string; arrived_at: string; arrival_estimated: boolean; operator_name: string };

const TITLES = new Set(['P', 'PAK', 'BAPAK', 'BPK', 'B', 'BU', 'IBU', 'H', 'HJ', 'HAJI', 'KEBUN', 'UD', 'CV', 'PT']);

/** The sender's own name: capitals without titles, spaces or punctuation. */
export function supplierKey(name: string) {
  const words = name.toUpperCase().split(/[^0-9A-Z]+/).filter(Boolean);
  const own = words.filter(word => !TITLES.has(word));
  return (own.length ? own : words).join('');
}

export function codePrefix(name: string) {
  const letters = supplierKey(name).replace(/[^A-Z]/g, '');
  const consonants = letters.replace(/[AEIOU]/g, '');
  return (consonants.length >= 3 ? consonants : letters).slice(0, 3).padEnd(3, 'X');
}

export function editDistance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** One or two misread letters, never more than a quarter of the name. */
export function nearlySameSupplier(a: string, b: string) {
  const [left, right] = [supplierKey(a), supplierKey(b)];
  return editDistance(left, right) <= Math.min(2, Math.max(left.length, right.length) / 4);
}

/** The official name behind a reading, or null unless exactly one supplier fits. */
export function matchSupplier(name: string, masters: string[]) {
  const same = [(master: string) => codeKey(master) === codeKey(name), (master: string) => supplierKey(master) === supplierKey(name),
    (master: string) => nearlySameSupplier(master, name)];
  for (const test of same) {
    const found = masters.filter(test);
    if (found.length) return found.length === 1 ? found[0] : null;
  }
  return null;
}

/** Replaces a misread sender on a receipt with the supplier it can only be; the reading stays in raw_value. */
export async function resolveSupplier(db: PoolClient, factoryId: string, note: Note): Promise<Issue[]> {
  const field = (note.header as Record<string, Field>).supplier_name;
  if (field?.status !== 'READ' || typeof field.normalized_value !== 'string') return [];
  const written = field.normalized_value;
  const { rows } = await db.query<{ name: string }>(`SELECT s.name FROM sobatnira.suppliers s
    JOIN sobatnira.factories f ON f.tenant_id=s.tenant_id WHERE f.id=$1 AND s.is_active`, [factoryId]);
  const official = matchSupplier(written, rows.map(({ name }) => name));
  if (!official) {
    return [{ code: 'SUPPLIER_NEW', severity: 'INFO', field_path: 'header.supplier_name', message: 'Nama pengirim belum ada di daftar pemasok.' }];
  }
  if (official === written) return [];
  field.raw_value ??= written;
  field.normalized_value = official;
  field.source = 'SYSTEM_DERIVED';
  return supplierKey(official) === supplierKey(written) ? [] : [{ code: 'SUPPLIER_NAME_MATCHED', severity: 'INFO',
    field_path: 'header.supplier_name', message: 'Nama pengirim disesuaikan dengan daftar pemasok.' }];
}

/** Cane arrives when its receipt is confirmed; a receipt of another day keeps its own date and is marked as estimated. */
export function arrival(receiptDate: string, confirmedAt: Date) {
  if (jakartaDay(confirmedAt) === receiptDate) return { at: confirmedAt.toISOString(), estimated: false };
  const time = new Date(confirmedAt.getTime() + 7 * 3_600_000).toISOString().slice(11, 23);
  return { at: new Date(`${receiptDate}T${time}+07:00`).toISOString(), estimated: true };
}

export async function findKloter(db: Queryable, documentId: string): Promise<Kloter | null> {
  const { rows: [row] } = await db.query<Omit<Kloter, 'arrived_at'> & { arrived_at: Date }>(`SELECT k.code,k.arrived_at,
    k.arrival_estimated,o.display_name AS operator_name FROM kloter_codes k JOIN operator_contacts o ON o.id=k.operator_id
    WHERE k.document_id=$1`, [documentId]);
  return row ? { ...row, arrived_at: row.arrived_at.toISOString() } : null;
}

/** Gives a confirmed receipt its kloter code. A receipt confirmed again keeps the code and time it already has. */
export async function assignKloterCode(db: Queryable, input: { documentId: string; factoryId: string; operatorId: string;
  supplier: string; receiptDate: string; confirmedAt: Date }) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`kloter-code:${input.factoryId}`]);
  const existing = await findKloter(db, input.documentId);
  if (existing) {
    await ensureKloterLot(db, input.factoryId, existing, input.supplier);
    return existing;
  }
  const [year, month, day] = input.receiptDate.split('-');
  const stem = `${codePrefix(input.supplier)}-${day}${month}${year.slice(2)}-`;
  const key = supplierKey(input.supplier);
  const { rows } = await db.query<{ code: string; supplier_key: string }>(
    'SELECT code,supplier_key FROM kloter_codes WHERE factory_id=$1 AND starts_with(code,$2)', [input.factoryId, stem]);
  const { rows: lots } = await db.query<{ code: string }>(`SELECT display_code AS code FROM sobatnira.lots
    WHERE factory_id=$1 AND upper(display_code) LIKE $2`, [input.factoryId, `${stem.slice(0, 3)}%`]);
  const taken = new Set([...rows, ...lots].map(({ code }) => codeKey(code)));
  const letters = rows.map(({ code }) => code.charCodeAt(code.length - 1));
  // shortcut: the 27th supplier with one prefix on one day shares the letter Z, the number still keeps the code unique.
  const letter = rows.find(row => row.supplier_key === key)?.code.at(-1) ??
    String.fromCharCode(Math.min(90, Math.max(64, ...letters) + 1));
  let delivery = 1;
  while (taken.has(codeKey(`${stem}${delivery}${letter}`))) delivery++;
  const { at, estimated } = arrival(input.receiptDate, input.confirmedAt);
  await db.query(`INSERT INTO kloter_codes (document_id,factory_id,code,supplier_key,receipt_date,arrived_at,arrival_estimated,operator_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (document_id) DO NOTHING`,
  [input.documentId, input.factoryId, `${stem}${delivery}${letter}`, key, input.receiptDate, at, estimated, input.operatorId]);
  const kloter = (await findKloter(db, input.documentId))!;
  await ensureKloterLot(db, input.factoryId, kloter, input.supplier);
  return kloter;
}

/**
 * The kloter shows on the Kloter page as soon as its receipt is sent with KIRIM (blueprint, 2026-12-19).
 * Stock is still posted only when the admin verifies the receipt.
 */
export async function ensureKloterLot(db: Queryable, factoryId: string, kloter: { code: string; arrived_at: string },
  supplier: string): Promise<string> {
  const { rows: [lot] } = await db.query<{ id: string }>(`SELECT id FROM sobatnira.lots
    WHERE factory_id=$1 AND upper(display_code)=upper($2) LIMIT 1`, [factoryId, kloter.code]);
  if (lot) return lot.id;
  const { rows: [factory] } = await db.query<{ tenant_id: string }>('SELECT tenant_id FROM sobatnira.factories WHERE id=$1', [factoryId]);
  const { rows: masters } = await db.query<{ id: string; name: string }>(`SELECT id,name FROM sobatnira.suppliers
    WHERE tenant_id=$1 AND is_active`, [factory.tenant_id]);
  const name = matchSupplier(supplier, masters.map(master => master.name));
  const supplierId = masters.find(master => master.name === name)?.id ?? (await db.query<{ id: string }>(
    'INSERT INTO sobatnira.suppliers (tenant_id,name) VALUES ($1,$2) RETURNING id', [factory.tenant_id, supplier.trim()])).rows[0].id;
  const { rows: [created] } = await db.query<{ id: string }>(`INSERT INTO sobatnira.lots
    (tenant_id,factory_id,supplier_id,display_code,received_at) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
  [factory.tenant_id, factoryId, supplierId, kloter.code, kloter.arrived_at]);
  return created.id;
}

/** Receipts confirmed before kloter codes existed, and not booked yet, get theirs before a photo can need them. */
export async function assignMissingCodes(db: Queryable, factoryId: string) {
  const { rows } = await db.query<{ documentId: string; supplier: string; receiptDate: string; operatorId: string; confirmedAt: Date }>(`
    SELECT d.id AS "documentId",h->'supplier_name'->>'normalized_value' AS supplier,h->'arrival_date'->>'normalized_value' AS "receiptDate",
      c.operator_id AS "operatorId",c.confirmed_at AS "confirmedAt"
    FROM source_documents d JOIN document_revisions r ON r.id=d.current_revision_id CROSS JOIN LATERAL (SELECT r.extraction->'header' AS h) x
    JOIN LATERAL (SELECT o.operator_id,o.confirmed_at FROM operator_confirmations o JOIN document_revisions v ON v.id=o.revision_id
      WHERE v.document_id=d.id ORDER BY v.version DESC LIMIT 1) c ON true
    WHERE d.factory_id=$1 AND d.document_type='TRUCK_ARRIVAL_NOTE' AND r.operator_status<>'PENDING'
      AND h->'supplier_name'->>'status'='READ' AND h->'arrival_date'->>'status'='READ' AND h->'kloter_code'->>'status' IS DISTINCT FROM 'READ'
      AND NOT EXISTS (SELECT 1 FROM kloter_codes k WHERE k.document_id=d.id)
      AND NOT EXISTS (SELECT 1 FROM admin_review_tasks t WHERE t.document_id=d.id AND t.status='VALIDATED')
    ORDER BY c.confirmed_at`, [factoryId]);
  for (const row of rows) await assignKloterCode(db, { factoryId, ...row });
}
