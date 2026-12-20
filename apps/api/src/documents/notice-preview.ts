import { resolve } from 'node:path';
import sharp = require('sharp');
import { MAX_EVIDENCE_PIXELS } from '../evidence/evidence.types';
import { imageWork } from '../evidence/image-work';
import { fields, type Field, type Note } from './contracts';

// Marked photos sent with the WhatsApp OCR summary: green read, yellow doubtful, red unreadable.
export type PreviewView = 'overview' | 'question';
export type PreviewBox = { bbox: [number, number, number, number]; tone: 'ok' | 'unsure' | 'unread' | 'focus'; label?: string };
type Tone = PreviewBox['tone'];
type Rect = { x: number; y: number; w: number; h: number };

const LOW_CONFIDENCE = 0.9;
const STROKE: Record<Tone, [string, number]> = {
  ok: ['#16a34a', 3], unsure: ['#eab308', 5], unread: ['#dc2626', 5], focus: ['#eab308', 6],
};
const FONT = resolve(__dirname, '../../assets/fonts/Inter-Regular.ttf');

// Same rule as fieldTone in integrations/openclaw/operator-copy.mjs.
function toneOf(field: Field): Exclude<Tone, 'focus'> | null {
  if (['NOT_PRESENT', 'BLANK', 'NOT_YET_FILLED'].includes(field.status)) return null;
  if (field.status !== 'READ' || field.normalized_value == null) return 'unread';
  return ['PADDLE_OCR', 'GEMINI_REREAD'].includes(field.source) && typeof field.confidence === 'number' &&
    field.confidence < LOW_CONFIDENCE ? 'unsure' : 'ok';
}

function boxOf(field: Field | undefined, asset: string) {
  return field?.evidence?.find(item => item.asset_id === asset && item.coordinate_space === 'ORIGINAL_IMAGE_NORMALIZED' &&
    item.bbox?.length === 4 && item.bbox.every(Number.isFinite) && item.bbox[2] > 0 && item.bbox[3] > 0)?.bbox as PreviewBox['bbox'] | undefined;
}

function union(boxes: PreviewBox['bbox'][]): PreviewBox['bbox'] {
  const x = Math.min(...boxes.map(b => b[0])), y = Math.min(...boxes.map(b => b[1]));
  return [x, y, Math.max(...boxes.map(b => b[0] + b[2])) - x, Math.max(...boxes.map(b => b[1] + b[3])) - y];
}

export function previewBoxes(note: Note, assetId: string, view: PreviewView, questionPath?: string | null): PreviewBox[] {
  const all = fields(note);
  if (view === 'question') {
    if (!questionPath) return [];
    const own = boxOf(all.find(([path]) => path === questionPath)?.[1], assetId);
    if (own) return [{ bbox: own, tone: 'focus' }];
    // A kloter code taken from a pasted sticker points at the sticker itself.
    const sticker = /^cane_blocks\.(\d+)\.cane_label$/.exec(questionPath);
    const parts = sticker ? all.filter(([path]) => path.startsWith(`cane_blocks.${sticker[1]}.sticker.`))
      .map(([, field]) => boxOf(field, assetId)).filter(box => box !== undefined) : [];
    return parts.length ? [{ bbox: union(parts), tone: 'focus' }] : [];
  }
  // Global row numbers, as the summary prints them.
  const rows = new Map<string, number>();
  for (const [path] of all) {
    const row = /^cane_blocks\.(\d+)\.batches\.(\d+)\./.exec(path);
    if (row && !rows.has(`${row[1]}.${row[2]}`)) rows.set(`${row[1]}.${row[2]}`, rows.size + 1);
  }
  return all.flatMap(([path, field]) => {
    // With a pasted sticker the kloter comes from the sticker; OCR text there is not a code to check.
    const label = /^cane_blocks\.(\d+)\.cane_label$/.exec(path);
    if (label && (note.cane_blocks as { sticker?: unknown }[])[Number(label[1])]?.sticker) return [];
    const tone = toneOf(field), bbox = boxOf(field, assetId);
    if (!tone || !bbox) return [];
    const pan = /^cane_blocks\.(\d+)\.batches\.(\d+)\.pan_number$/.exec(path);
    return [{ bbox, tone, ...(pan ? { label: String(rows.get(`${pan[1]}.${pan[2]}`)) } : {}) }];
  });
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));

// The part of the photo to show, in normalized raw-axis coordinates.
function region(boxes: PreviewBox[], view: PreviewView, aspect: number): Rect {
  const [x, y, w, h] = union(boxes.map(box => box.bbox));
  if (view === 'overview') {
    const left = clamp(x - 0.04), top = clamp(y - 0.04);
    return { x: left, y: top, w: clamp(x + w + 0.04) - left, h: clamp(y + h + 0.04) - top };
  }
  const width = Math.max(3 * w, 0.3);
  // Keep the zoom at least half as tall as it is wide so a tiny box does not become a thin strip.
  const height = Math.max(4 * h, 0.5 * width * aspect);
  const left = clamp(x + w / 2 - width / 2), top = clamp(y + h / 2 - height / 2);
  return { x: left, y: top, w: clamp(left + width) - left, h: clamp(top + height) - top };
}

// EXIF orientation as explicit steps, applied one pass at a time so their order is certain.
const STEPS: Record<number, ('r90' | 'r180' | 'r270' | 'flip' | 'flop')[]> = {
  2: ['flop'], 3: ['r180'], 4: ['flip'], 5: ['r90', 'flop'], 6: ['r90'], 7: ['r90', 'flip'], 8: ['r270'],
};
function turn(rect: Rect, step: string, w: number, h: number): Rect {
  if (step === 'flop') return { ...rect, x: w - rect.x - rect.w };
  if (step === 'flip') return { ...rect, y: h - rect.y - rect.h };
  if (step === 'r180') return { ...rect, x: w - rect.x - rect.w, y: h - rect.y - rect.h };
  if (step === 'r90') return { x: h - rect.y - rect.h, y: rect.x, w: rect.h, h: rect.w };
  return { x: rect.y, y: w - rect.x - rect.w, w: rect.h, h: rect.w };
}

export async function renderPreview(bytes: Buffer, boxes: PreviewBox[], view: PreviewView): Promise<Buffer> {
  if (!boxes.length) throw new Error('No boxes to draw');
  return imageWork.run(async () => {
    const options = { limitInputPixels: MAX_EVIDENCE_PIXELS, failOn: 'warning' as const };
    const meta = await sharp(bytes, options).metadata();
    const W = meta.width ?? 0, H = meta.height ?? 0;
    if (!W || !H) throw new Error('Photo without size');
    const area = region(boxes, view, W / H);
    const crop = { left: Math.floor(area.x * W), top: Math.floor(area.y * H),
      width: Math.max(1, Math.round(area.w * W)), height: Math.max(1, Math.round(area.h * H)) };
    crop.width = Math.min(crop.width, W - crop.left);
    crop.height = Math.min(crop.height, H - crop.top);
    const turned = (meta.orientation ?? 1) >= 5;
    const outRaw = Math.min(view === 'overview' ? 1280 : 1024, turned ? crop.height : crop.width);
    const scale = outRaw / (turned ? crop.height : crop.width);
    // No autoOrient here: OCR boxes refer to the raw pixel axes.
    let image = await sharp(bytes, options).timeout({ seconds: 10 }).extract(crop)
      .resize({ width: Math.round(crop.width * scale), height: Math.round(crop.height * scale) }).png().toBuffer();
    let w = Math.round(crop.width * scale), h = Math.round(crop.height * scale);
    let rects = boxes.map(box => ({ box, rect: { x: (box.bbox[0] * W - crop.left) * scale, y: (box.bbox[1] * H - crop.top) * scale,
      w: box.bbox[2] * W * scale, h: box.bbox[3] * H * scale } }));
    for (const step of STEPS[meta.orientation ?? 1] ?? []) {
      const next = sharp(image);
      image = await (step === 'flip' ? next.flip() : step === 'flop' ? next.flop() : next.rotate(Number(step.slice(1)))).png().toBuffer();
      rects = rects.map(item => ({ ...item, rect: turn(item.rect, step, w, h) }));
      if (step === 'r90' || step === 'r270') [w, h] = [h, w];
    }
    const badge = Math.max(18, Math.min(32, Math.round(w / 40)));
    const shapes: string[] = [], texts: sharp.OverlayOptions[] = [];
    for (const { box, rect } of rects) {
      const [color, stroke] = STROKE[box.tone];
      shapes.push(`<rect x="${rect.x.toFixed(1)}" y="${rect.y.toFixed(1)}" width="${rect.w.toFixed(1)}" height="${rect.h.toFixed(1)}" ` +
        `fill="none" stroke="${color}" stroke-width="${stroke}"/>`);
      if (!box.label) continue;
      const width = badge * (0.6 + 0.45 * box.label.length);
      const left = Math.max(0, Math.round(rect.x - width - 4)), top = Math.max(0, Math.min(h - badge, Math.round(rect.y + rect.h / 2 - badge / 2)));
      shapes.push(`<rect x="${left}" y="${top}" width="${width.toFixed(1)}" height="${badge}" rx="4" fill="#111827"/>`);
      const text = await sharp({ text: { text: `<span foreground="white">${box.label}</span>`, font: 'Inter', fontfile: FONT,
        rgba: true, width: Math.round(width - 6), height: badge - 6 } }).png().toBuffer({ resolveWithObject: true });
      texts.push({ input: text.data, left: Math.round(left + (width - text.info.width) / 2), top: Math.round(top + (badge - text.info.height) / 2) });
    }
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${shapes.join('')}</svg>`);
    return sharp(image).composite([{ input: svg, left: 0, top: 0 }, ...texts]).jpeg({ quality: 80 }).toBuffer();
  });
}
