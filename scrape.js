/**
 * scrape.js – LinkedIn Newsletter → HTML + PDF Pipeline
 *
 * Usage:
 *   node scrape.js               (process all articles)
 *   node scrape.js 0 10          (process articles 0–9)
 *   node scrape.js 0 10 --force  (re-process even if marked done)
 *
 * Optional env:
 *   LI_AT=<cookie>  LinkedIn session cookie for authenticated scraping
 */

import { chromium } from 'playwright';
import * as cheerio from 'cheerio';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ARTICLES_JSON = path.join(__dirname, 'articles.json');
const PROGRESS_JSON = path.join(__dirname, 'progress.json');
const OUTPUT_BASE   = path.join(__dirname, 'bess-article');
const CSS_SOURCE    = path.join(__dirname, 'bess-article', 'frst article', 'sub', 'first_article.css');
const DELAY_MIN       = 5000;
const DELAY_MAX       = 12000;
const RESTART_EVERY   = 20; // restart browser to avoid memory leaks
const FORCE           = process.argv.includes('--force');

const sleep     = ms => new Promise(r => setTimeout(r, ms));
const randDelay = () => DELAY_MIN + Math.random() * (DELAY_MAX - DELAY_MIN);

function urlToSlug(url) {
  try {
    return new URL(url).pathname.split('/').filter(Boolean).pop() || 'article';
  } catch {
    return 'article';
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function loadProgress() {
  try {
    return JSON.parse(fs.readFileSync(PROGRESS_JSON, 'utf-8'));
  } catch {
    return { done: [], failed: [] };
  }
}

function saveProgress(p) {
  fs.writeFileSync(PROGRESS_JSON, JSON.stringify(p, null, 2));
}

function parseLdJson($) {
  try {
    const raw = $('script[type="application/ld+json"]').first().html();
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function formatDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  } catch {
    return iso;
  }
}

async function downloadImage(page, url, destPath) {
  if (!url || url.startsWith('data:')) return false;
  try {
    const bytes = await page.evaluate(async imageUrl => {
      const res = await fetch(imageUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      return Array.from(new Uint8Array(buf));
    }, url);
    fs.writeFileSync(destPath, Buffer.from(bytes));
    return true;
  } catch (e) {
    console.warn(`    ⚠ Image download failed: ${e.message}`);
    return false;
  }
}

function buildHTML({ title, authorName, authorHeadline, publishDate, coverSrc, profileSrc, bodyHtml }) {
  const dateLabel = publishDate.startsWith('Published')
    ? publishDate
    : `Published ${publishDate}`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(title)} | LinkedIn</title>
    <link rel="stylesheet" href="sub/article.css">
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap" rel="stylesheet">
</head>
<body>
    <header class="top-nav">
        <div class="nav-container">
            <div class="logo">
                <svg viewBox="0 0 24 24" width="34" height="34" fill="#0a66c2"><path d="M20.5 2h-17A1.5 1.5 0 002 3.5v17A1.5 1.5 0 003.5 22h17a1.5 1.5 0 001.5-1.5v-17A1.5 1.5 0 0020.5 2zM8 19H5v-9h3zM6.5 8.25A1.75 1.75 0 118.3 6.5a1.78 1.78 0 01-1.8 1.75zM19 19h-3v-4.74c0-1.42-.6-1.93-1.38-1.93A1.74 1.74 0 0013 14.19a.66.66 0 000 .14V19h-3v-9h2.9v1.3a3.11 3.11 0 012.7-1.4c1.55 0 3.36.86 3.36 3.66z"></path></svg>
            </div>
            <div class="nav-actions">
                <a href="#" class="btn-secondary">Join now</a>
                <a href="#" class="btn-primary">Sign in</a>
            </div>
        </div>
    </header>

    <main class="article-main">
        <article class="article-container">
            <figure class="cover-image-container">
                <img class="cover-image" src="${coverSrc}" alt="${escapeHtml(title)}">
            </figure>

            <div class="article-content-wrapper">
                <h1 class="article-title">${escapeHtml(title)}</h1>

                <div class="author-section">
                    <img src="${profileSrc}" alt="${escapeHtml(authorName)}" class="author-avatar">
                    <div class="author-info">
                        <h2 class="author-name">${escapeHtml(authorName)}</h2>
                        <p class="author-headline">${escapeHtml(authorHeadline)}</p>
                        <p class="article-date">${escapeHtml(dateLabel)}</p>
                    </div>
                    <button class="follow-btn">+ Follow</button>
                </div>

                <div class="article-body">
${bodyHtml}
                </div>
            </div>
        </article>
    </main>
</body>
</html>`;
}

function buildArticleCSS(sourceCSS) {
  const printCSS = `

/* Print / PDF */
@media print {
    .top-nav, .follow-btn, .nav-actions { display: none !important; }
    body { background: #fff; }
    .article-main { margin: 0; padding: 0; }
    .article-container {
        box-shadow: none;
        border: none;
        border-radius: 0;
        max-width: 100%;
        width: 100%;
    }
    .cover-image-container { padding-bottom: 35%; }
    .article-content-wrapper { padding: 24px 32px; }
    .article-title { font-size: 26px; }
    .article-body { font-size: 14px; }
    .article-body p { margin-bottom: 12px; }
    .inline-image-container img { max-width: 100%; border-radius: 4px; }
}
`;
  return sourceCSS + printCSS;
}

function cleanBodyHtml(html) {
  const $ = cheerio.load(`<div id="wrap">${html}</div>`, null, false);
  const root = $('#wrap');

  root.find('span').each((_, el) => {
    const cls = $(el).attr('class') || '';
    if (cls.includes('font-[700]') || cls.includes('700')) {
      $(el).replaceWith(`<strong>${$(el).html()}</strong>`);
    } else {
      $(el).replaceWith($(el).html() || '');
    }
  });

  root.find('*').each((_, el) => {
    const attribs = el.attribs || {};
    for (const key of Object.keys(attribs)) {
      if (key === 'href' || key === 'src' || key === 'alt') continue;
      $(el).removeAttr(key);
    }
  });

  return root
    .html()
    .replace(/<!---->/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function scrapeArticle(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 });

  try {
    await page.waitForSelector('[data-test-id="article-content-blocks"]', { timeout: 20000 });
  } catch {
    try {
      await page.waitForSelector('h1.pulse-title', { timeout: 10000 });
    } catch {}
  }

  await page.evaluate(async () => {
    await new Promise(resolve => {
      let last = 0;
      const id = setInterval(() => {
        window.scrollBy(0, 600);
        if (document.body.scrollHeight === last) {
          clearInterval(id);
          resolve();
        }
        last = document.body.scrollHeight;
      }, 200);
      setTimeout(() => {
        clearInterval(id);
        resolve();
      }, 10000);
    });
  });
  await sleep(2500);

  const html = await page.content();
  const $ = cheerio.load(html);
  const ld = parseLdJson($);

  const title =
    $('h1.pulse-title').first().text().trim() ||
    $('meta[property="og:title"]').attr('content') ||
    ld?.name ||
    'Untitled Article';

  const authorName =
    $('.base-main-card__title').first().text().trim() ||
    ld?.author?.name ||
    'Neeraj Kumar Singal';

  const authorHeadline =
    $('.base-main-card__description, .base-main-card__subtitle')
      .first()
      .text()
      .trim() ||
    'Founder @ Semco Group, Entrepreneur, Lithium Battery Testing & Assembly Solutions, Electric vehicles, Strategic Planning, Design & Solution of BESS Manufacturing';

  let publishDate =
    $('.base-main-card__metadata').first().text().trim() ||
    (ld?.datePublished ? `Published ${formatDate(ld.datePublished)}` : '');

  if (/^\d{4}-\d{2}-\d{2}/.test(publishDate)) {
    publishDate = `Published ${formatDate(publishDate)}`;
  }

  const coverImageUrl =
    $('img.cover-img__image').attr('src') ||
    $('img[data-embed-id="cover-image"]').attr('src') ||
    ld?.image?.url ||
    $('meta[property="og:image"]').attr('content') ||
    '';

  const profileImageUrl =
    $('.base-main-card img').first().attr('src') ||
    ld?.author?.image ||
    '';

  const blocksRoot = $('[data-test-id="article-content-blocks"]').first();
  const bodyParts = [];

  if (blocksRoot.length) {
    blocksRoot.children().each((_, block) => {
      const $b = $(block);

      if ($b.is('[data-test-id="publishing-image-block"]') || $b.find('[data-test-id="publishing-image-block"]').length) {
        const img = $b.find('img').first();
        const src = img.attr('src') || img.attr('data-delayed-url') || '';
        if (src && !src.startsWith('data:')) {
          bodyParts.push({
            type: 'image',
            src,
            alt: img.attr('alt') || 'Article content image',
          });
        }
        return;
      }

      if ($b.hasClass('article-main__content') || $b.find('.article-main__content').length) {
        const inner = $b.hasClass('article-main__content') ? $b : $b.find('.article-main__content').first();
        inner.find('span.font-\\[700\\], span[class*="font-[700]"]').each((__, el) => {
          $(el).replaceWith(`<strong>${$(el).html()}</strong>`);
        });
        const chunk = inner.html()?.trim();
        if (chunk) bodyParts.push({ type: 'html', html: chunk });
      }
    });
  }

  return {
    title: title.replace(/\s+/g, ' ').trim(),
    authorName: authorName.replace(/\s+/g, ' ').trim(),
    authorHeadline: authorHeadline.replace(/\s+/g, ' ').trim(),
    publishDate,
    coverImageUrl,
    profileImageUrl,
    bodyParts,
  };
}

async function processArticle(context, page, url, index, total) {
  const slug = urlToSlug(url);
  const articleDir = path.join(OUTPUT_BASE, slug);
  const subDir = path.join(articleDir, 'sub');

  console.log(`\n[${index}/${total}] ▶ ${slug}`);
  fs.mkdirSync(subDir, { recursive: true });

  const cssDest = path.join(subDir, 'article.css');
  if (!fs.existsSync(cssDest)) {
    const srcCSS = fs.readFileSync(CSS_SOURCE, 'utf-8');
    fs.writeFileSync(cssDest, buildArticleCSS(srcCSS));
  }

  const scraped = await scrapeArticle(page, url);
  const { title, authorName, authorHeadline, publishDate, coverImageUrl, profileImageUrl, bodyParts } = scraped;

  if (!bodyParts.length) {
    throw new Error('No article content blocks found');
  }

  const coverSrc = 'sub/cover_image.jpg';
  const profileSrc = 'sub/profile_image.jpg';

  if (coverImageUrl) {
    await downloadImage(page, coverImageUrl, path.join(subDir, 'cover_image.jpg'));
  }
  if (profileImageUrl) {
    await downloadImage(page, profileImageUrl, path.join(subDir, 'profile_image.jpg'));
  }

  let imgCounter = 0;
  const bodyChunks = [];

  for (const part of bodyParts) {
    if (part.type === 'image') {
      imgCounter++;
      const localName = `inline_image_${imgCounter}.jpg`;
      await downloadImage(page, part.src, path.join(subDir, localName));
      bodyChunks.push(
        `    <figure class="inline-image-container" style="margin: 24px 0;">\n` +
          `        <img src="sub/${localName}" alt="${escapeHtml(part.alt)}" style="width: 100%; border-radius: 8px;">\n` +
          `    </figure>`
      );
    } else {
      bodyChunks.push(cleanBodyHtml(part.html));
    }
  }

  const bodyHtml = bodyChunks.join('\n\n');
  console.log(`    ↳ blocks: ${bodyParts.length}, inline images: ${imgCounter}`);

  const htmlContent = buildHTML({
    title,
    authorName,
    authorHeadline,
    publishDate,
    coverSrc,
    profileSrc,
    bodyHtml,
  });

  const htmlPath = path.join(articleDir, `${slug}.html`);
  fs.writeFileSync(htmlPath, htmlContent, 'utf-8');
  console.log(`    ✓ HTML → ${slug}.html`);

  const pdfPath = path.join(articleDir, `${slug}.pdf`);
  const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');
  const pdfPage = await context.newPage();

  try {
    await pdfPage.goto(fileUrl, { waitUntil: 'networkidle', timeout: 60000 });
    await pdfPage.waitForTimeout(2000);
    await pdfPage.pdf({
      path: pdfPath,
      format: 'A4',
      printBackground: true,
      margin: { top: '12mm', bottom: '12mm', left: '10mm', right: '10mm' },
    });
    console.log(`    ✓ PDF  → ${slug}.pdf`);
  } finally {
    await pdfPage.close();
  }

  return { slug, title };
}

function buildContextOpts() {
  const contextOpts = {
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 900 },
  };
  if (process.env.LI_AT) {
    contextOpts.storageState = {
      cookies: [
        {
          name: 'li_at',
          value: process.env.LI_AT,
          domain: '.linkedin.com',
          path: '/',
          httpOnly: true,
          secure: true,
          sameSite: 'None',
        },
      ],
    };
  }
  return contextOpts;
}

async function createSession(launchOpts) {
  const browser = await chromium.launch(launchOpts);
  const context = await browser.newContext(buildContextOpts());
  const page = await context.newPage();
  return { browser, context, page };
}

(async () => {
  const articles = JSON.parse(fs.readFileSync(ARTICLES_JSON, 'utf-8'));
  const progress = loadProgress();

  const args = process.argv.filter(a => !a.startsWith('--'));
  const startIdx = parseInt(args[2] ?? 0, 10);
  const endIdx = parseInt(args[3] ?? articles.length, 10);
  const batch = articles.slice(startIdx, endIdx);

  console.log('═══════════════════════════════════════════════════');
  console.log('  LinkedIn Newsletter → HTML + PDF Pipeline');
  console.log('═══════════════════════════════════════════════════');
  console.log(`  Total articles   : ${articles.length}`);
  console.log(`  Processing range : ${startIdx} – ${endIdx} (${batch.length} articles)`);
  console.log(`  Already done     : ${progress.done.length}`);
  if (FORCE) console.log('  Force mode       : ON (re-scrape completed URLs)');
  console.log('───────────────────────────────────────────────────\n');

  const launchOpts = {
    headless: true,
    args: ['--disable-blink-features=AutomationControlled'],
  };

  if (process.env.LI_AT) console.log('  Using LI_AT cookie for authentication\n');

  let successCount = 0;
  let failCount = 0;
  let skipCount = 0;
  let processedSinceRestart = 0;

  let { browser, context, page } = await createSession(launchOpts);

  for (let i = 0; i < batch.length; i++) {
    const url = batch[i];
    const globalIdx = startIdx + i + 1;

    if (!FORCE && progress.done.includes(url)) {
      console.log(`[${globalIdx}/${articles.length}] ⏭ SKIP: ${urlToSlug(url)}`);
      skipCount++;
      continue;
    }

    if (processedSinceRestart >= RESTART_EVERY) {
      console.log('    ♻ Restarting browser (memory cleanup)…');
      await browser.close();
      ({ browser, context, page } = await createSession(launchOpts));
      processedSinceRestart = 0;
    }

    try {
      await processArticle(context, page, url, globalIdx, articles.length);
      await page.goto('about:blank').catch(() => {});
      if (!progress.done.includes(url)) progress.done.push(url);
      progress.failed = progress.failed.filter(f => f.url !== url);
      saveProgress(progress);
      successCount++;
      processedSinceRestart++;
    } catch (err) {
      console.error(`    ✗ FAILED: ${err.message}`);
      if (!progress.failed.find(f => f.url === url)) {
        progress.failed.push({ url, error: err.message, time: new Date().toISOString() });
      }
      saveProgress(progress);
      failCount++;
      processedSinceRestart++;
    }

    const hasMore = batch.slice(i + 1).some(u => FORCE || !progress.done.includes(u));
    if (hasMore) {
      const delay = randDelay();
      console.log(`    ⏱ Waiting ${(delay / 1000).toFixed(1)}s…`);
      await sleep(delay);
    }
  }

  await browser.close();

  console.log('\n═══════════════════════════════════════════════════');
  console.log(`  ✅ Success : ${successCount}`);
  console.log(`  ⏭ Skipped  : ${skipCount}`);
  console.log(`  ❌ Failed  : ${failCount}`);
  console.log('═══════════════════════════════════════════════════');
})();
