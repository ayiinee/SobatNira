import fontkit from '@pdf-lib/fontkit';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { InsightChart } from '../production/assistant-insight';
import { number } from './copy';

type Glyphs = { unitsPerEm: number; hasGlyphForCodePoint(code: number): boolean;
  layout(text: string): { advanceWidth: number; glyphs: Array<{ advanceWidth: number; path: { toSVG(): string } }>; positions: Array<{ xAdvance: number; xOffset: number; yOffset: number }> } };
let loaded: Glyphs | undefined;
const font = () => loaded ??= fontkit.create(readFileSync(resolve(__dirname, '../../assets/fonts/Inter-Regular.ttf'))) as unknown as Glyphs;

// Colours of the owner workspace in the app.
const GREEN = '#174B35', MUTED = '#5C6F67', GRID = '#DDE5DF', PAPER = '#FFFFFF', GOLD = '#B97105';
const SIZE = 1080, LEFT = 60, RIGHT = SIZE - 60, TOP = 205, BOTTOM = 970;
// At 360 px on a phone a third of these sizes remains.
const TITLE = 56, BODY = 36;

const readable = (value: string) => [...value.replace(/\s+/g, ' ').trim()].filter(char => font().hasGlyphForCodePoint(char.codePointAt(0)!)).join('');
const width = (value: string, size: number) => font().layout(value).advanceWidth * size / font().unitsPerEm;
function fit(value: string, size: number, max: number) {
  let text = readable(value);
  if (width(text, size) <= max) return text;
  while (text && width(`${text}…`, size) > max) text = text.slice(0, -1);
  return `${text.trimEnd()}…`;
}

/** Text as outlines, so the server needs no fonts. */
function text(value: string, x: number, y: number, size: number, color: string, anchor: 'start' | 'middle' | 'end' = 'start') {
  const scale = size / font().unitsPerEm, { glyphs, positions, advanceWidth } = font().layout(value);
  let pen = x - (anchor === 'end' ? 1 : anchor === 'middle' ? .5 : 0) * advanceWidth * scale;
  return glyphs.map((glyph, index) => {
    const path = glyph.path.toSVG(), at = pen + positions[index].xOffset * scale;
    pen += positions[index].xAdvance * scale;
    return path && `<path transform="translate(${at.toFixed(2)} ${y.toFixed(2)}) scale(${scale.toFixed(5)} ${(-scale).toFixed(5)})" d="${path}" fill="${color}"/>`;
  }).join('');
}

const show = (value: number, unit: string) => unit.startsWith('Rp') ? `${value < 0 ? '-' : ''}Rp${number(Math.abs(Math.round(value)))}`
  : unit === '%' ? `${number(value)}%` : `${number(value)} ${unit}`;
const dashes = (x1: number, y1: number, x2: number, y2: number) =>
  `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${GOLD}" stroke-width="4" stroke-dasharray="14 10"/>`;

/** The name above each bar leaves the whole width for long supplier names. */
function bars({ points, unit, average }: InsightChart) {
  const values = [...points.map(point => point.value), ...average == null ? [] : [average]];
  const low = Math.min(0, ...values), span = Math.max(0, ...values) - low || 1;
  const x = (value: number) => LEFT + (value - low) / span * (RIGHT - LEFT);
  const row = Math.min(130, (BOTTOM - TOP) / points.length), bar = Math.min(26, row - BODY - 14);
  const rows = points.map(({ label, value }, index) => {
    const y = TOP + index * row, amount = show(value, unit), from = Math.min(x(0), x(value));
    return text(fit(label, BODY, RIGHT - LEFT - width(amount, BODY) - 30), LEFT, y + BODY, BODY, GREEN) + text(amount, RIGHT, y + BODY, BODY, GREEN, 'end') +
      `<rect x="${LEFT}" y="${(y + BODY + 10).toFixed(1)}" width="${RIGHT - LEFT}" height="${bar.toFixed(1)}" rx="4" fill="${GRID}" opacity=".5"/>` +
      `<rect x="${from.toFixed(1)}" y="${(y + BODY + 10).toFixed(1)}" width="${Math.max(3, Math.abs(x(value) - x(0))).toFixed(1)}" height="${bar.toFixed(1)}" rx="4" fill="${GREEN}"/>` +
      (average == null ? '' : `<rect x="${(x(average) - 5).toFixed(1)}" y="${(y + BODY + 5).toFixed(1)}" width="10" height="${(bar + 10).toFixed(1)}" fill="${GOLD}" stroke="${PAPER}" stroke-width="3"/>`);
  });
  return rows.join('');
}

function line({ points, unit, average }: InsightChart) {
  const values = [...points.map(point => point.value), ...average == null ? [] : [average]];
  const low = Math.min(...values), high = Math.max(...values), pad = (high - low) * .15 || Math.abs(high) * .1 || 1;
  const [from, to] = [low < 0 ? low - pad : Math.max(0, low - pad), high + pad];
  const ticks = [0, 1, 2, 3].map(step => from + (to - from) * step / 3), labels = ticks.map(value => show(Number(value.toPrecision(3)), unit));
  const left = LEFT + Math.max(...labels.map(label => width(label, BODY))) + 24, right = RIGHT - 30, bottom = BOTTOM - 60;
  const x = (index: number) => points.length === 1 ? (left + right) / 2 : left + index / (points.length - 1) * (right - left);
  const y = (value: number) => bottom - (value - from) / (to - from) * (bottom - TOP - 40);
  const grid = ticks.map((value, index) => `<line x1="${left.toFixed(1)}" y1="${y(value).toFixed(1)}" x2="${RIGHT}" y2="${y(value).toFixed(1)}" stroke="${GRID}" stroke-width="2"/>` +
    text(labels[index], left - 24, y(value) + BODY / 3, BODY, MUTED, 'end')).join('');
  const shown = [...new Set(points.length < 4 ? points.map((_, index) => index) : [0, 1, 2, 3].map(step => Math.round(step * (points.length - 1) / 3)))];
  const dates = shown.map((index, place) => text(fit(points[index].label, BODY, 220), x(index), BOTTOM, BODY, MUTED,
    points.length > 1 && place === shown.length - 1 ? 'end' : points.length > 1 && !place ? 'start' : 'middle')).join('');
  const last = points.length - 1, final = show(points[last].value, unit);
  // The value sits on the side the line does not come from.
  const below = last > 0 && points[last - 1].value > points[last].value;
  return grid + (average == null ? '' : dashes(left, y(average), RIGHT, y(average))) +
    `<polyline points="${points.map(({ value }, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ')}" fill="none" stroke="${GREEN}" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>` +
    `<circle cx="${x(last).toFixed(1)}" cy="${y(points[last].value).toFixed(1)}" r="12" fill="${GREEN}" stroke="${PAPER}" stroke-width="5"/>` +
    text(final, Math.min(x(last) + width(final, BODY) / 2, RIGHT), y(points[last].value) + (below ? 30 + BODY * .75 : -30), BODY, GREEN, 'end') + dates;
}

export function chartSvg(input: InsightChart, o: { title: string; period: string }) {
  const chart = { ...input, points: input.points.filter(point => Number.isFinite(point.value)),
    average: Number.isFinite(input.average ?? NaN) ? input.average : null };
  const unit = { '%': 'persen', kg: 'kilogram', jam: 'jam', Rp: 'rupiah', 'Rp/kg tebu': 'rupiah per kg tebu' }[chart.unit] ?? chart.unit;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">` +
    `<rect width="${SIZE}" height="${SIZE}" fill="${PAPER}"/>` +
    text(fit(o.title, TITLE, RIGHT - LEFT), LEFT, 110, TITLE, GREEN) + text(fit(`${o.period}, dalam ${unit}`, BODY, RIGHT - LEFT), LEFT, 168, BODY, MUTED) +
    (!chart.points.length ? text('Belum ada data', SIZE / 2, SIZE / 2, BODY, MUTED, 'middle') : chart.kind === 'line' ? line(chart) : bars(chart)) +
    (chart.average == null || !chart.points.length ? '' : dashes(LEFT, 1027, LEFT + 62, 1027) +
      text(`Rata-rata pabrik ${show(chart.average, chart.unit)}`, LEFT + 84, 1040, BODY, MUTED)) + '</svg>';
}

export const chartPng = (chart: InsightChart, o: { title: string; period: string }) => sharp(Buffer.from(chartSvg(chart, o))).png().toBuffer();
