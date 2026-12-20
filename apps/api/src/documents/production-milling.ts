import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { DatabaseSession } from '../database/database.service';
import { MillingRepository } from '../milling/milling.repository';
import { decimal } from '../production/decimal';
import { createNoteBatches } from '../production/note-batches';
import { object, Pagination, text, timestamp, uuid } from '../production/production.dto';
import { Field, Note } from './contracts';
import { requireProductionAccess } from './production-access';
import { StockReconciliation } from './stock-reconciliation';

type PostedMilling = {
  id: string; cane_label: string; lot_id: string; juice_produced_liters: string;
  occurred_at: Date; revision_id: string; other_sheets_liters: number;
};

function read(field: Field | undefined) {
  return field?.status === 'READ' ? field.normalized_value : null;
}

function noteBlocks(note: Note) {
  if (note.document_type !== 'PRODUCTION_NOTE' || !Array.isArray(note.cane_blocks) || !note.cane_blocks.length) {
    throw new ConflictException('Nota produksi harus memiliki blok tebu.');
  }
  const result = new Map<string, unknown[]>();
  for (const block of note.cane_blocks) {
    const label = read(block.cane_label);
    if (typeof label !== 'string' || !label.trim() || result.has(label.trim())) {
      throw new ConflictException('Lengkapi label tebu yang unik pada setiap blok sebelum pengesahan.');
    }
    result.set(label.trim(), block.batches.map((row: {
      row_reference: string; pan_number?: Field; cooking?: { isi_kg?: Field; jam_turun?: Field };
    }) => ({
      rowReference: row.row_reference,
      wokNumber: read(row.pan_number),
      contentsKg: row.cooking?.isi_kg?.unit === 'kg' ? read(row.cooking.isi_kg) : null,
      finishTime: read(row.cooking?.jam_turun),
    })));
  }
  return result;
}

/** Litres per kloter from ISI (1 kg = 1 L). "45 + 70" starts a kloter with 45 kg left over from the section before it. */
export function juiceSuggestions(note: Note): Record<string, number> {
  type Block = { cane_label: Field; batches: Array<{ cooking?: { isi_kg?: Field; isi_previous_kg?: Field } }> };
  const blocks = (note.cane_blocks ?? []) as Block[];
  const kg = (field: Field | undefined) => Number(read(field) ?? 0);
  return Object.fromEntries(blocks.flatMap((block, index) => {
    const label = read(block.cane_label);
    const filled = block.batches.filter((row) => read(row.cooking?.isi_kg) != null);
    if (typeof label !== 'string' || !filled.length) return [];
    const own = filled.reduce((sum, { cooking }) => sum + kg(cooking?.isi_kg) - kg(cooking?.isi_previous_kg), 0);
    const total = Number((own + kg(blocks[index + 1]?.batches[0]?.cooking?.isi_previous_kg)).toFixed(3));
    return total > 0 ? [[label.trim(), total]] : [];
  }));
}

function parseTopUps(input: unknown) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 100) throw new BadRequestException('Tambahan nira wajib berupa daftar blok.');
  const rows = input.map((item) => {
    const row = object(item, ['cane_label', 'added_liters']);
    return { caneLabel: text(row.cane_label, 'cane_label', 300), addedLiters: decimal(row.added_liters, 'added_liters') };
  });
  if (new Set(rows.map(({ caneLabel }) => caneLabel)).size !== rows.length) {
    throw new BadRequestException('Satu blok hanya boleh memiliki satu tambahan nira.');
  }
  return rows;
}

function parseMappings(input: unknown) {
  if (!Array.isArray(input) || input.length > 100) throw new BadRequestException('Isian penggilingan wajib berupa daftar blok.');
  const labels = new Set<string>();
  const lots = new Set<string>();
  return input.map((item) => {
    const row = object(item, ['cane_label', 'lot_id', 'occurred_at', 'juice_produced_liters']);
    const caneLabel = text(row.cane_label, 'cane_label', 300);
    const lotId = uuid(row.lot_id, 'lot_id');
    if (labels.has(caneLabel) || lots.has(lotId)) throw new BadRequestException('Satu blok harus memilih satu kloter yang berbeda.');
    labels.add(caneLabel);
    lots.add(lotId);
    return { caneLabel, lotId, occurredAt: timestamp(row.occurred_at, 'occurred_at'),
      juiceProducedLiters: decimal(row.juice_produced_liters, 'juice_produced_liters', true) };
  });
}

@Injectable()
export class ProductionMilling {
  constructor(private readonly milling: MillingRepository, private readonly stock: StockReconciliation) {}

  async choices(db: DatabaseSession, userId: string, factoryId: string, page: Pagination) {
    const access = await requireProductionAccess(db, userId, factoryId);
    const { rows } = await db.query(`SELECT l.id,l.display_code AS "displayCode",l.received_at AS "receivedAt",
      s.name AS "supplierName" FROM sobatnira.lots l
      JOIN sobatnira.suppliers s ON s.tenant_id=l.tenant_id AND s.id=l.supplier_id
      JOIN sobatnira.intake_records i ON i.tenant_id=l.tenant_id AND i.factory_id=l.factory_id AND i.lot_id=l.id AND NOT i.is_synthetic
      WHERE l.tenant_id=$1 AND l.factory_id=$2 AND NOT EXISTS (
        SELECT 1 FROM sobatnira.milling_records m WHERE m.tenant_id=l.tenant_id AND m.factory_id=l.factory_id AND m.lot_id=l.id
      ) ORDER BY l.received_at DESC,l.id LIMIT $3 OFFSET $4`,
    [access.tenantId, factoryId, page.limit + 1, page.offset]);
    return { items: rows.slice(0, page.limit), next_offset: rows.length > page.limit ? page.offset + page.limit : null };
  }

  /** The milling this page booked, and that of a kloter which started on another sheet and continues on this one. */
  async posted(db: DatabaseSession, factoryId: string, documentId: string, version: number, note: Note | null) {
    const { rows } = await db.query<PostedMilling>(`SELECT m.id,m.ocr_cane_label AS cane_label,m.lot_id,
      COALESCE(c.quantity_after,m.juice_produced_liters)::text AS juice_produced_liters,
      m.occurred_at,COALESCE(c.revision_id,m.ocr_revision_id) AS revision_id,
      (COALESCE(c.quantity_after,m.juice_produced_liters)-o.liters
        -CASE WHEN m.ocr_document_id=$2 THEN m.juice_produced_liters ELSE 0 END)::float8 AS other_sheets_liters
      FROM sobatnira.milling_records m JOIN document_revisions r ON r.id=m.ocr_revision_id AND r.document_id=m.ocr_document_id
      JOIN sobatnira.lots l ON l.tenant_id=m.tenant_id AND l.factory_id=m.factory_id AND l.id=m.lot_id
      LEFT JOIN LATERAL (
        SELECT revision_id,quantity_after FROM sobatnira.stock_reconciliations
          WHERE milling_record_id=m.id AND (document_id<>$2 OR revision_version<=$3) ORDER BY created_at DESC LIMIT 1
      ) c ON true
      CROSS JOIN LATERAL (SELECT COALESCE(sum(quantity_delta),0) AS liters FROM sobatnira.stock_reconciliations
        WHERE milling_record_id=m.id AND document_id=$2 AND revision_version<=$3) o
      WHERE m.factory_id=$1 AND (m.ocr_document_id=$2 AND r.version<=$3 OR m.ocr_document_id<>$2
        AND m.ocr_cane_label=ANY($4::text[]) AND l.display_code=m.ocr_cane_label)
      ORDER BY m.ocr_cane_label,m.ocr_document_id<>$2,m.occurred_at DESC`,
    [factoryId, documentId, version, (note?.cane_blocks as { cane_label: Field }[] | undefined ?? []).map(block => read(block.cane_label))]);
    return rows.filter((row, index) => row.cane_label !== rows[index - 1]?.cane_label);
  }

  async post(db: DatabaseSession, input: { documentId: string; revisionId: string; version: number;
    userId: string; factoryId: string; note: Note; mappings: unknown; topUps: unknown }) {
    const access = await requireProductionAccess(db, input.userId, input.factoryId);
    const blocks = noteBlocks(input.note);
    const prior = await this.posted(db, input.factoryId, input.documentId, input.version, input.note);
    const mappings = parseMappings(input.mappings);
    const topUps = parseTopUps(input.topUps).map(({ caneLabel, addedLiters }) => {
      const record = prior.find((item) => item.cane_label === caneLabel);
      if (!record) throw new ConflictException('Tambahan nira hanya untuk blok yang sudah dibukukan.');
      return { lotId: record.lot_id, addedLiters };
    });
    const bookedLabels = new Set(prior.map((record) => record.cane_label));
    if (prior.some((record) => !blocks.has(record.cane_label))) {
      throw new ConflictException('Label tebu yang sudah dibukukan berubah. Periksa revisi sebelum pengesahan.');
    }
    if (mappings.length !== blocks.size - bookedLabels.size ||
        mappings.some(({ caneLabel }) => !blocks.has(caneLabel) || bookedLabels.has(caneLabel))) {
      throw new ConflictException('Lengkapi penggilingan untuk setiap blok baru. Blok yang sudah dibukukan tetap sama.');
    }

    const { rows: [approved] } = await db.query<{ extraction: Note }>(`SELECT r.extraction FROM document_approvals a
      JOIN document_revisions r ON r.id=a.revision_id WHERE a.document_id=$1 AND a.revision_id<>$2 ORDER BY r.version DESC LIMIT 1`,
    [input.documentId, input.revisionId]);
    const before = approved ? noteBlocks(approved.extraction) : new Map<string, unknown[]>();
    const extended = prior.filter(({ cane_label }) => blocks.get(cane_label)!.length > (before.get(cane_label)?.length ?? 0))
      .map(record => ({ lotId: record.lot_id }));

    // All document reviews lock lots in UUID order so multi-block approvals can compete safely.
    for (const { lotId } of [...mappings, ...topUps, ...extended].sort((a, b) => a.lotId.localeCompare(b.lotId))) {
      if (!await this.milling.lot(db, access, lotId)) {
        throw new ConflictException('Kloter penggilingan tidak tersedia pada pabrik ini.');
      }
    }

    // A closed kloter takes no new rows, with or without more juice.
    for (const { lotId } of extended) await this.stock.lockOpenLot(db, [access.tenantId, access.factoryId, lotId]);

    for (const mapping of mappings) {
      const intake = await this.milling.intakeAndBalance(db, access, mapping.lotId, false);
      if (!intake || intake.alreadyMilled || !intake.stockMatches) {
        throw new ConflictException('Kloter memerlukan penerimaan sah, saldo tebu yang sesuai, dan belum dibukukan penggilingannya.');
      }
      if (Date.parse(mapping.occurredAt) < intake.occurredAt.getTime()) {
        throw new ConflictException('Waktu penggilingan tidak boleh mendahului penerimaan tebu.');
      }
      await this.milling.postMilling(db, access, { ...mapping, reportedBatches: blocks.get(mapping.caneLabel)! },
        intake, { synthetic: false, ocrDocumentId: input.documentId, ocrRevisionId: input.revisionId, caneLabel: mapping.caneLabel });
      // Each wok row of the block becomes a draft batch for the admin to validate (1 wajan = 1 batch).
      await createNoteBatches(db, access, { documentId: input.documentId, revisionId: input.revisionId, extraction: input.note },
        mapping.lotId, mapping.caneLabel, mapping.occurredAt);
    }

    for (const topUp of topUps) {
      await this.stock.topUp(db, access, { id: input.revisionId, document_id: input.documentId, version: input.version }, topUp);
    }

    return this.posted(db, input.factoryId, input.documentId, input.version, input.note);
  }
}
