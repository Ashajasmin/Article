/**
 * Debug script: dumps the page HTML and lists all major containers
 * to find the correct selectors for article content.
 */
import { chromium } from 'playwright';
import fs from 'fs';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  });
  const page = await context.newPage();

  const url = 'https://www.linkedin.com/pulse/why-data-centers-need-bess-neeraj-kumar-singal-vosic';
  console.log('Loading:', url);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

  // Wait for content
  try { await page.waitForSelector('h1', { timeout: 15000 }); } catch {}
  await page.waitForTimeout(5000);

  // Scroll page
  await page.evaluate(async () => {
    for (let i = 0; i < 10; i++) {
      window.scrollBy(0, 500);
      await new Promise(r => setTimeout(r, 300));
    }
  });
  await page.waitForTimeout(3000);

  const html = await page.content();
  fs.writeFileSync('debug_page.html', html);
  console.log(`Saved full page HTML (${html.length} bytes) to debug_page.html`);

  // Find potential content containers
  const containers = await page.evaluate(() => {
    const results = [];
    const allDivs = document.querySelectorAll('div, article, section, main');
    for (const el of allDivs) {
      const cls = el.className || '';
      const id = el.id || '';
      const tag = el.tagName;
      const textLen = (el.textContent || '').length;
      const childImgs = el.querySelectorAll('img').length;
      const childPs = el.querySelectorAll('p').length;

      // Look for containers with substantial text content
      if (textLen > 500 && childPs > 2) {
        results.push({
          tag,
          id: id.substring(0, 80),
          class: cls.substring(0, 120),
          textLength: textLen,
          paragraphs: childPs,
          images: childImgs,
          depth: getDepth(el),
        });
      }
    }

    function getDepth(el) {
      let d = 0;
      let p = el.parentElement;
      while (p) { d++; p = p.parentElement; }
      return d;
    }

    // Sort by depth (deepest = most specific)
    results.sort((a, b) => b.depth - a.depth);
    return results.slice(0, 20);
  });

  console.log('\n── Potential content containers (deepest first) ──\n');
  for (const c of containers) {
    console.log(`  <${c.tag}> class="${c.class}" id="${c.id}"`);
    console.log(`     text=${c.textLength} chars, ${c.paragraphs} <p>, ${c.images} <img>, depth=${c.depth}`);
    console.log();
  }

  // Also check specific selectors
  const selectors = [
    'div.reader-article-content',
    '[data-test-id="article-content"]',
    'article .content',
    '.article-content',
    '.pulse-article-card__content',
    '.article__content',
    'section.article-body',
    '.reader-content',
    '.article-main__content',
    'div.article-cover-image + div',
    'div[class*="article"]',
    'div[class*="content"]',
    'div[class*="body"]',
    'div[class*="reader"]',
    'div[class*="pulse"]',
  ];

  console.log('── Selector check ──\n');
  for (const sel of selectors) {
    const count = await page.evaluate((s) => document.querySelectorAll(s).length, sel);
    if (count > 0) {
      const info = await page.evaluate((s) => {
        const el = document.querySelector(s);
        return {
          tag: el.tagName,
          class: (el.className || '').substring(0, 100),
          textLen: (el.textContent || '').length,
          children: el.children.length,
        };
      }, sel);
      console.log(`  ✓ "${sel}" → ${count} match(es), text=${info.textLen}, children=${info.children}`);
    }
  }

  // Dump the h1 and nearby structure
  const h1Info = await page.evaluate(() => {
    const h1 = document.querySelector('h1');
    if (!h1) return 'No h1 found';
    let parent = h1.parentElement;
    let path = [];
    while (parent && path.length < 8) {
      path.push(`<${parent.tagName} class="${(parent.className||'').substring(0, 60)}">`);
      parent = parent.parentElement;
    }
    return {
      h1Text: h1.textContent.substring(0, 100),
      h1Class: h1.className,
      ancestorPath: path,
    };
  });
  console.log('\n── H1 info ──');
  console.log(JSON.stringify(h1Info, null, 2));

  await browser.close();
})();
