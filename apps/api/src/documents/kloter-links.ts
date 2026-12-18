import { QueryResult, QueryResultRow } from 'pg';
import { Field, Note } from './contracts';

export type Queryable = { query<T extends QueryResultRow = QueryResultRow>(sql: string, args?: unknown[]): Promise<QueryResult<T>> };
type Lot = { id: string; code: string | null; supplier: string; supplier_id: string; received_at: string;
  net_weight_kg: string | null; intake_document_id: string | null; milled: boolean };
type Truck = { document_id: string; arrival_date: string | null; supplier: string | null; net_weight_kg: number | null };
export type KloterLink = {
  // Block index for a production note; null for the code written on a truck note.
  block: number | null;
  code: string;
  status: 'MATCHED' | 'PENDING' | 'AMBIGUOUS' | 'UNMATCHED' | 'DUPLICATE';
  lot?: Lot;
  truck?: Truck;
  days?: number;
  date_conflict?: boolean;
  duplicate_rows?: number[];
};
type Block = { cane_label: Field; section?: Record<string, Field>; batches: Array<{ pan_number: Field; cooking: { jam_turun: Field } }> };

const read = (field?: Field) => field?.status === 'READ' ? field.normalized_value : null;
// Codes are compared on letters and digits only: "K-243", "K 243" and "k243" are the same written code.
export const codeKey = (value: unknown) => typeof value === 'string' ? value.toUpperCase().replace(/[^0-9A-Z]/g, '') : '';
const sqlKey = (expression: string) => `upper(regexp_replace(${expression},'[^[:alnum:]]','','g'))`;
export const jakartaDay = (at: string | Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date(at));

/** The production day of a section. A blank one continues the day of the section above it. */
export function sectionDate(note: Note, index: number) {
  const blocks = note.cane_blocks as Pick<Block, 'section'>[];
  const written = blocks.slice(0, index + 1).map(block => read(block.section?.production_date)).filter(Boolean).at(-1);
  return written ?? read((note.header as Record<string, Field> | undefined)?.production_date);
}

function truckOf(document: string, header: Record<string, Field> | null): Truck {
  const weight = read(header?.net_weight_kg);
  return { document_id: document, arrival_date: (read(header?.arrival_date) as string | null) ?? null,
    supplier: (read(header?.supplier_name) as string | null) ?? null, net_weight_kg: typeof weight === 'number' ? weight : null };
}

/**
 * Candidate kloter for each written code: an official lot with the same display code, the lot a validated truck
 * note with that code was booked into, or a truck note still waiting for admin. Results are suggestions only;
 * the admin still chooses the lot when validating.
 * shortcut: codes are matched with a scan of the factory's lots and current truck notes, fine for thousands of
 * notes per factory; add expression indexes on the normalized codes when a factory grows past that.
 */
export async function kloterLinks(db: Queryable, factoryId: string, documentId: string, note: Note | null) {
  if (!note) return [];
  const header = note.header as Record<string, Field> | undefined;
  const blocks = note.document_type === 'PRODUCTION_NOTE' ? note.cane_blocks as Block[] : [];
  const probes = note.document_type === 'TRUCK_ARRIVAL_NOTE'
    ? [{ block: null, code: codeKey(read(header?.kloter_code)) }]
    : blocks.map((block, index) => ({ block: index as number | null, code: codeKey(read(block.cane_label)) }));
  const codes = [...new Set(probes.map(({ code }) => code).filter(Boolean))];
  if (!codes.length) return [];
  const { rows } = await db.query<{ kind: 'lot' | 'note' | 'row'; code: string; item: Record<string, unknown> }>(`
    WITH codes AS (SELECT unnest($2::text[]) AS code),
    notes AS (
      SELECT c.code, d.id AS document_id, r.extraction->'header' AS header, i.lot_id
      FROM codes c JOIN source_documents d ON d.factory_id=$1 AND d.document_type='TRUCK_ARRIVAL_NOTE' AND d.id<>$3
      JOIN document_revisions r ON r.id=d.current_revision_id
      LEFT JOIN sobatnira.intake_records i ON i.factory_id=d.factory_id AND i.ocr_document_id=d.id
      LEFT JOIN kloter_codes k ON k.document_id=d.id
      WHERE ${sqlKey(`COALESCE(k.code,CASE WHEN r.extraction #>> '{header,kloter_code,status}'='READ'
        THEN r.extraction #>> '{header,kloter_code,normalized_value}' END)`)}=c.code
    ), lots AS (
      SELECT DISTINCT ON (c.code,l.id) c.code,l.id,l.display_code AS code_text,l.received_at,s.name AS supplier,l.supplier_id,
        i.net_weight_kg::text AS net_weight_kg,i.ocr_document_id AS intake_document_id,
        EXISTS (SELECT 1 FROM sobatnira.milling_records m WHERE m.tenant_id=l.tenant_id AND m.factory_id=l.factory_id
          AND m.lot_id=l.id AND m.ocr_document_id IS DISTINCT FROM $3) AS milled
      FROM codes c JOIN sobatnira.lots l ON l.factory_id=$1
      JOIN sobatnira.suppliers s ON s.tenant_id=l.tenant_id AND s.id=l.supplier_id
      LEFT JOIN sobatnira.intake_records i ON i.tenant_id=l.tenant_id AND i.factory_id=l.factory_id AND i.lot_id=l.id
      WHERE ${sqlKey('l.display_code')}=c.code OR l.id IN (SELECT n.lot_id FROM notes n WHERE n.code=c.code)
    ), rows AS (
      SELECT DISTINCT ${sqlKey(`b #>> '{cane_label,normalized_value}'`)} AS code,
        x #>> '{pan_number,normalized_value}' AS pan, x #>> '{cooking,jam_turun,normalized_value}' AS finish
      FROM source_documents d JOIN document_revisions r ON r.id=d.current_revision_id,
        jsonb_array_elements(r.extraction->'cane_blocks') b, jsonb_array_elements(b->'batches') x
      WHERE $4::boolean AND d.factory_id=$1 AND d.document_type='PRODUCTION_NOTE' AND d.id<>$3
        AND b #>> '{cane_label,status}'='READ' AND x #>> '{pan_number,status}'='READ'
        AND x #>> '{cooking,jam_turun,status}'='READ'
        AND ${sqlKey(`b #>> '{cane_label,normalized_value}'`)}=ANY($2::text[])
    )
    SELECT 'lot' AS kind,code,jsonb_build_object('id',id,'code',code_text,'supplier',supplier,'supplier_id',supplier_id,'received_at',received_at,
      'net_weight_kg',net_weight_kg,'intake_document_id',intake_document_id,'milled',milled) AS item FROM lots
    UNION ALL SELECT 'note',code,jsonb_build_object('document_id',document_id,'header',header,'lot_id',lot_id) FROM notes
    UNION ALL SELECT 'row',code,jsonb_build_object('pan',pan,'finish',finish) FROM rows`,
  [factoryId, codes, documentId, note.document_type === 'PRODUCTION_NOTE']);
  const of = <T>(kind: string, code: string) => rows.filter(row => row.kind === kind && row.code === code).map(row => row.item as T);

  return probes.filter(({ code }) => code).map(({ block, code }): KloterLink => {
    const lots = of<Lot>('lot', code);
    const notes = of<{ document_id: string; header: Record<string, Field> | null; lot_id: string | null }>('note', code);
    const waiting = notes.filter(item => !item.lot_id);
    const written = String(block === null ? read(header?.kloter_code) : read(blocks[block].cane_label));
    let link: KloterLink;
    if (block === null) {
      // A truck note's code is new, already a lot waiting for its receipt, or already used by another note.
      const used = lots.filter(lot => lot.intake_document_id && lot.intake_document_id !== documentId);
      const own = lots.find(lot => lot.intake_document_id === documentId);
      link = own ? { block, code: written, status: 'MATCHED', lot: own }
        : used.length || waiting.length ? { block, code: written, status: 'DUPLICATE', ...(used[0] ? { lot: used[0] }
          : { truck: truckOf(waiting[0].document_id, waiting[0].header) }) }
          : lots.length === 1 ? { block, code: written, status: 'MATCHED', lot: lots[0] }
            : { block, code: written, status: lots.length ? 'AMBIGUOUS' : 'UNMATCHED' };
      return link;
    }
    if (lots.length === 1) {
      const booked = notes.find(item => item.lot_id === lots[0].id);
      link = { block, code: written, status: 'MATCHED', lot: lots[0],
        ...(booked ? { truck: truckOf(booked.document_id, booked.header) } : {}) };
    } else if (lots.length > 1 || waiting.length > 1) link = { block, code: written, status: 'AMBIGUOUS' };
    else if (waiting.length === 1) link = { block, code: written, status: 'PENDING', truck: truckOf(waiting[0].document_id, waiting[0].header) };
    else link = { block, code: written, status: 'UNMATCHED' };
    const arrived = link.lot ? jakartaDay(link.lot.received_at) : link.truck?.arrival_date;
    const { section } = blocks[block], produced = sectionDate(note, block);
    if (typeof produced === 'string' && arrived) {
      link.days = Math.round((Date.parse(produced) - Date.parse(arrived)) / 86_400_000);
      // A day taken from another section proves no conflict.
      link.date_conflict = link.days < 0 && (!section || read(section.production_date) !== null);
    }
    const seen = new Set(of<{ pan: string; finish: string }>('row', code).map(row => `${row.pan}|${row.finish}`));
    const repeated = blocks[block].batches.flatMap((row, index) =>
      seen.has(`${read(row.pan_number)}|${read(row.cooking.jam_turun)}`) ? [index] : []);
    if (repeated.length) link.duplicate_rows = repeated;
    return link;
  });
}
