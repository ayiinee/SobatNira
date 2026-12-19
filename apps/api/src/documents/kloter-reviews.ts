import { Field } from './contracts';

/** Review statuses that keep a kloter in "Perlu Ditinjau". */
export const WAITING_REVIEW = ['PENDING_VALIDATION', 'MANUAL_REVIEW_REQUIRED', 'RETURNED_FOR_CORRECTION'];

export type PendingNote = { task_id: string; document_id: string; status: string; document_type: string; version: number;
  received_at: string; receipt_code: string | null; arrived_at: string | null; extraction: Record<string, unknown> | null };

type Batch = { pan: unknown; jam_turun: unknown; grade: unknown; hasil_kg: unknown };
export type KloterReview = { code: string | null; supplier: unknown; received_at: string | null; net_weight_kg: unknown;
  cane_type: unknown; brix: unknown; batches: Batch[]; notes: Omit<PendingNote, 'receipt_code' | 'arrived_at' | 'extraction'>[] };

const value = (field: unknown) => (field as Field | undefined)?.status === 'READ' ? (field as Field).normalized_value : null;

/** Groups notes waiting for approval by kloter ID: the receipt makes the kloter, production notes fill its batches. */
export function groupKloterReviews(notes: PendingNote[]): KloterReview[] {
  const kloter = new Map<string, KloterReview>();
  const unknown: KloterReview[] = [];
  const entry = (code: string | null) => {
    const made: KloterReview = { code, supplier: null, received_at: null, net_weight_kg: null, cane_type: null, brix: null,
      batches: [], notes: [] };
    if (code === null) unknown.push(made);
    else if (kloter.has(code)) return kloter.get(code)!;
    else kloter.set(code, made);
    return made;
  };
  const ordered = [...notes].sort((a, b) => Number(b.document_type === 'TRUCK_ARRIVAL_NOTE') -
    Number(a.document_type === 'TRUCK_ARRIVAL_NOTE'));
  for (const { receipt_code, arrived_at, extraction, ...note } of ordered) {
    if (note.document_type === 'TRUCK_ARRIVAL_NOTE') {
      const header = (extraction?.header ?? {}) as Record<string, unknown>;
      const item = entry(receipt_code);
      Object.assign(item, { supplier: value(header.supplier_name), received_at: arrived_at ?? value(header.arrival_date),
        net_weight_kg: value(header.net_weight_kg), cane_type: value(header.cane_type), brix: value(header.brix) });
      item.notes.push(note);
      continue;
    }
    const blocks = (extraction?.cane_blocks ?? []) as { cane_label?: unknown; sticker?: Record<string, unknown>;
      batches?: Record<string, any>[] }[];
    const seen = new Set<KloterReview>();
    let unread: KloterReview | undefined;
    for (const block of blocks.length ? blocks : [{}]) {
      const label = value(block.cane_label);
      const item = typeof label === 'string' && label.trim() ? entry(label.trim()) : (unread ??= entry(null));
      // A kloter not received yet still shows what its sticker says.
      if (item.code === null && block.sticker) Object.assign(item, { supplier: value(block.sticker.supplier_name),
        net_weight_kg: value(block.sticker.net_weight_kg), cane_type: value(block.sticker.cane_type), brix: value(block.sticker.brix) });
      for (const row of block.batches ?? []) item.batches.push({ pan: value(row.pan_number), jam_turun: value(row.cooking?.jam_turun),
        grade: value(row.output?.grade), hasil_kg: value(row.output?.hasil_kg) });
      if (!seen.has(item)) item.notes.push(note);
      seen.add(item);
    }
  }
  return [...kloter.values(), ...unknown];
}
