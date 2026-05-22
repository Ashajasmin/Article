/**
 * Rename article folders/files to article1 - {slug} … article316 - {slug}
 * Order follows articles.json exactly.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = path.join(__dirname, 'bess-article');
const articles = JSON.parse(fs.readFileSync(path.join(__dirname, 'articles.json'), 'utf-8'));

function urlToSlug(url) {
  return new URL(url).pathname.split('/').filter(Boolean).pop();
}

function prefix(n) {
  return `article${n}`;
}

function newBaseName(n, slug) {
  return `${prefix(n)} - ${slug}`;
}

const plan = articles.map((url, i) => {
  const n = i + 1;
  const slug = urlToSlug(url);
  const oldDir = path.join(BASE, slug);
  const newDir = path.join(BASE, newBaseName(n, slug));
  return { n, slug, oldDir, newDir, newBase: newBaseName(n, slug) };
});

// Find existing prefixed folders (already renamed)
const existing = fs.readdirSync(BASE).filter(d => /^article\d+ - /.test(d));

let renamed = 0;
let skipped = 0;
const errors = [];

// Phase 1: move to temp names to avoid collisions
for (const item of plan) {
  const { oldDir, newDir, n, slug, newBase } = item;
  const tempDir = path.join(BASE, `__tmp_${n}__${slug}`);

  let sourceDir = oldDir;
  if (!fs.existsSync(sourceDir)) {
    if (fs.existsSync(newDir)) {
      skipped++;
      continue;
    }
    errors.push({ n, slug, error: 'Source folder not found' });
    continue;
  }

  if (path.resolve(sourceDir) === path.resolve(newDir)) {
    skipped++;
    continue;
  }

  try {
    fs.renameSync(sourceDir, tempDir);
    const oldHtml = path.join(tempDir, `${slug}.html`);
    const oldPdf = path.join(tempDir, `${slug}.pdf`);
    const newHtml = path.join(tempDir, `${newBase}.html`);
    const newPdf = path.join(tempDir, `${newBase}.pdf`);
    if (fs.existsSync(oldHtml)) fs.renameSync(oldHtml, newHtml);
    if (fs.existsSync(oldPdf)) fs.renameSync(oldPdf, newPdf);
    fs.renameSync(tempDir, newDir);
    renamed++;
    console.log(`[${n}/316] ✓ ${newBase}`);
  } catch (e) {
    errors.push({ n, slug, error: e.message });
    console.error(`[${n}/316] ✗ ${slug}: ${e.message}`);
  }
}

console.log('\n─────────────────────────────');
console.log(`Renamed : ${renamed}`);
console.log(`Skipped : ${skipped} (already correct)`);
console.log(`Errors  : ${errors.length}`);
if (errors.length) {
  console.log(errors.slice(0, 10));
  process.exit(1);
}
