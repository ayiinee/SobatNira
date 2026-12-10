import { BadRequestException, HttpException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import Ajv from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const SCHEMA_VERSION = '1.0.0';
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export function requireDispatchProtocol(version: string | undefined) {
  if (version !== '2') throw new HttpException('DISPATCH_PROTOCOL_REQUIRED',426);
}
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type DocumentType = 'TRUCK_ARRIVAL_NOTE' | 'PRODUCTION_NOTE' | 'UNKNOWN';
export type Evidence = { asset_id: string; coordinate_space: string; bbox: number[]; page_index?: number | null };
export type Issue = { code: string; severity: 'INFO' | 'WARNING' | 'ERROR' | 'BLOCKER'; message: string; field_path?: string; candidates?: unknown; receipts?: unknown };
export type Field = {
  raw_value: string | null;
  normalized_value: string | number | boolean | null;
  status: string;
  source: string;
  unit: string | null;
  confidence: number | null;
  evidence: Evidence[];
  alternatives?: { value: string | number | null; source: string; confidence: number | null }[];
};
export type Note = { document_type: Exclude<DocumentType, 'UNKNOWN'>; schema_version: string; issues: Issue[]; [key: string]: unknown };
export type Inbound = {
  provider: 'BAILEYS'; provider_message_id: string; chat_id: string; sender_phone_e164: string;
  provider_timestamp: string; message_type: 'IMAGE' | 'TEXT'; quoted_message_id?: string | null;
  caption?: string | null; media_mime_type?: string | null; media_file_name?: string | null;
};
export type Envelope = {
  request_id: string; document_id: string; submission_id: string; revision_id: string;
  source_asset_id: string; document_type: DocumentType; schema_version: string;
  status: 'COMPLETED' | 'PARTIAL' | 'NEEDS_REVIEW' | 'FAILED'; extraction: Note | null;
  issues: Issue[]; processing: Record<string, unknown>;
};

const ajv = new Ajv({ strict: false });
addFormats(ajv);
const schema = (name: string) => JSON.parse(readFileSync(resolve(__dirname, '../../../../docs/ai/schemas', `${name}.schema.json`), 'utf8'));
const inbound = ajv.compile<Inbound>(schema('whatsapp-inbound-event'));
const envelope = ajv.compile<Envelope>(schema('extraction-envelope'));
const truck = ajv.compile<Note>(schema('truck-arrival-note'));
const production = ajv.compile<Note>(schema('production-note'));

export function requireServiceToken(actual: string | undefined, expected: string | undefined) {
  if (!expected) throw new ServiceUnavailableException('Otorisasi layanan belum dikonfigurasi');
  const input = Buffer.from(actual ?? '');
  const secret = Buffer.from(expected);
  if (secret.length !== input.length || !timingSafeEqual(secret, input)) throw new UnauthorizedException();
}

export function readInbound(value: unknown, type: Inbound['message_type'], key?: string) {
  if (!inbound(value) || value.message_type !== type || key !== `baileys:${value.provider_message_id}` ||
      value.provider_message_id.length > 255 || value.chat_id.length > 255 ||
      (value.quoted_message_id?.length ?? 0) > 255 || (value.caption?.length ?? 0) > 4096 ||
      (value.media_file_name?.length ?? 0) > 255) {
    throw new BadRequestException('Metadata pesan atau Idempotency-Key tidak valid');
  }
  return value;
}

export function requireUuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new BadRequestException('ID dokumen atau revisi tidak valid');
  return value.toLowerCase();
}

function sourceEvidence(value: unknown, asset: string): boolean {
  if (!value || typeof value !== 'object') return false;
  const { asset_id, coordinate_space, bbox } = value as Evidence;
  if (asset_id !== asset || coordinate_space !== 'ORIGINAL_IMAGE_NORMALIZED' ||
      !Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite)) return false;
  const [x, y, w, h] = bbox;
  return x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1 + 1e-9 && y + h <= 1 + 1e-9;
}

export function readEnvelope(value: unknown, ids: {
  request_id: string; document_id: string; submission_id: string; revision_id: string; source_asset_id: string;
}, sourceHash?: string): Envelope {
  const evidence = (item: unknown) => sourceEvidence(item, ids.source_asset_id);
  const issues = (items: Issue[]) => items.every(issue => {
    const refs = (issue as Issue & { evidence?: unknown })?.evidence;
    return refs === undefined || (Array.isArray(refs) && refs.every(evidence));
  });
  if (!envelope(value) || value.schema_version !== SCHEMA_VERSION ||
      Object.entries(ids).some(([key, id]) => value[key as keyof Envelope] !== id) ||
      (!value.extraction && value.status === 'COMPLETED') ||
      !issues(value.issues) ||
      (value.processing.source_sha256 !== undefined &&
        (typeof value.processing.source_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.processing.source_sha256) ||
         (sourceHash !== undefined && value.processing.source_sha256 !== sourceHash))) ||
      (value.processing.raw_ocr !== undefined &&
        (!Array.isArray(value.processing.raw_ocr) || !value.processing.raw_ocr.every(evidence))) ||
      (value.extraction && (value.status === 'FAILED' ||
        !validNote(value.extraction, value.document_type) || !issues(value.extraction.issues) ||
        fields(value.extraction).some(([, field]) => !field.evidence.every(evidence))))) {
    throw new Error('INVALID_OCR_CONTRACT');
  }
  if (value.extraction?.document_type === 'PRODUCTION_NOTE' &&
    (value.extraction.cane_blocks as { batches: object[] }[]).some(block =>
      block.batches.some(row => 'output_verification' in row))) throw new Error('INVALID_OCR_CONTRACT');
  return value;
}

export const WEIGHT_FIELDS: ReadonlySet<string> = new Set(['net_weight_kg', 'isi_kg', 'isi_previous_kg', 'tambah_kg', 'hasil_kg']);

const OPTIONAL_FIELDS = new Set(['brix', 'gamping', 'isi_kg', 'isi_previous_kg', 'tambah_kg', 'shift', 'chef',
  'vehicle_number', 'receiving_operator']);
// An unclear optional field is marked in the summary; it never holds back KIRIM or the admin's approval.
// The day of a section decides when its kloter was cooked. Sticker cells only serve to find the kloter, which is asked once as cane_label.
export function optionalField(path: string) {
  if (path.endsWith('.section.production_date')) return false;
  return /\.(?:sticker|section)\./.test(path) || OPTIONAL_FIELDS.has(path.split('.').at(-1)!);
}

export function validNote(value: unknown, type: DocumentType): value is Note {
  if (!(type === 'TRUCK_ARRIVAL_NOTE' ? truck(value) : type === 'PRODUCTION_NOTE' && production(value))) return false;
  const note = value as Note;
  return note.schema_version === SCHEMA_VERSION && fields(note).every(([path, field]) => {
    const key = path.split('.').at(-1);
    const weight = WEIGHT_FIELDS.has(key!);
    return (!weight || (field.unit === 'kg' && (field.normalized_value === null ||
      (typeof field.normalized_value === 'number' && Number.isFinite(field.normalized_value) && field.normalized_value >= 0)))) &&
      (key !== 'brix' || field.unit === null);
  });
}

export function fields(value: unknown, path = ''): Array<[string, Field]> {
  if (!value || typeof value !== 'object') return [];
  if ('raw_value' in value && 'normalized_value' in value && 'evidence' in value) return [[path, value as Field]];
  return Object.entries(value).flatMap(([key, child]) => fields(child, path ? `${path}.${key}` : key));
}
