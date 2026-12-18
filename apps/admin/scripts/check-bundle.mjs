// Fails when preview-only code leaked into the production bundle (run after `npm run build`).
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../dist/assets/', import.meta.url));
const banned = ['PREVIEWSECRET', 'preview-api', 'example.com', 'installPreview'];
const hits = readdirSync(dir).flatMap((f) => {
  const text = readFileSync(dir + f, 'utf8');
  return banned.filter((b) => text.includes(b)).map((b) => `${f}: ${b}`);
});
if (hits.length) { console.error(`Preview code in production bundle:\n${hits.join('\n')}`); process.exit(1); }
console.log('Bundle clean.');
