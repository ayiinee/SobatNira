const assert = require('node:assert/strict');
const { test } = require('node:test');
const sharp = require('sharp');
const { chartPng, chartSvg } = require('../dist/whatsapp/chart.js');

const o = { title: 'Rendemen per pemasok', period: '30 hari terakhir' };
const bars = (values, extra = {}) => ({ kind: 'bars', metric: 'rendemen', unit: '%', average: 7.2,
  points: values.map((value, index) => ({ label: `Kebun ${index + 1}`, value, key: String(index) })), ...extra });
const line = values => ({ ...bars(values), kind: 'line', points: values.map((value, index) => ({ label: `${index + 1}/12`, value, key: String(index) })) });

test('bars and a line are square pictures', async () => {
  for (const chart of [bars([8.1, 7.4, 6.9]), line([7, 7.4, 6.8, 7.9])]) {
    const { width, height, format } = await sharp(await chartPng(chart, o)).metadata();
    assert.deepEqual([width, height, format], [1080, 1080, 'png']);
  }
});

test('odd data still draws', async () => {
  const long = bars(Array.from({ length: 12 }, (_, index) => 9 - index / 3));
  long.points.forEach(point => { point.label = 'Kebun Sumber Makmur Sejahtera Abadi Jaya'; });
  const charts = [long, bars([1200, -350, -900], { unit: 'Rp/kg tebu', average: null }), bars([0, 0]), bars([5]), bars([7, 7, 7]), bars([-2, -3]),
    line([7]), line([7, 7, 7]), line([-5, 4, 0]), line(Array.from({ length: 366 }, (_, index) => index % 9)), bars([NaN, 4]), bars([]),
    bars([3], { points: [{ label: '<b>&"Kebun"</b> 🌾 甘蔗', value: 3, key: 'x' }] })];
  for (const chart of charts) {
    const svg = chartSvg(chart, o);
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
    assert.doesNotMatch(svg, /<text/, 'a server without fonts must draw the same picture');
    assert.equal((await sharp(await chartPng(chart, o)).metadata()).width, 1080);
  }
});
