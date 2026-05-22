import { chromium } from 'playwright';
import fs from 'fs';

(async () => {
  console.log('Launching browser...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
  });
  const page = await context.newPage();

  const url = 'https://www.linkedin.com/newsletters/lithium-ion-battery-7050361201565835264';
  console.log(`Navigating to ${url}...`);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

  console.log('Page loaded. Starting scroll loop to fetch articles...');
  
  let previousHeight = 0;
  let currentHeight = await page.evaluate(() => document.body.scrollHeight);
  let scrollCount = 0;
  let noChangeCount = 0;
  const maxScrolls = 200; // Large number to load all ~315 articles if possible
  
  while (scrollCount < maxScrolls && noChangeCount < 10) {
    previousHeight = currentHeight;
    
    // Scroll to the bottom of the page
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    scrollCount++;
    console.log(`Scroll #${scrollCount}...`);
    
    // Wait for dynamic content to load
    await page.waitForTimeout(3000 + Math.random() * 2000);
    
    // Check height again
    currentHeight = await page.evaluate(() => document.body.scrollHeight);
    if (currentHeight === previousHeight) {
      noChangeCount++;
      console.log(`Height did not change. Attempt ${noChangeCount}/10...`);
    } else {
      noChangeCount = 0;
    }
    
    // Also log the current count of article links found
    const pulseLinks = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('a'));
      return links
        .map(a => a.href)
        .filter(href => href && href.includes('/pulse/'));
    });
    const uniqueLinks = [...new Set(pulseLinks)];
    console.log(`Current unique article links found: ${uniqueLinks.length}`);
  }

  // Final extraction
  const pulseLinks = await page.evaluate(() => {
    const links = Array.from(document.querySelectorAll('a'));
    return links
      .map(a => a.href)
      .filter(href => href && href.includes('/pulse/'));
  });
  
  const uniqueLinks = [...new Set(pulseLinks)];
  console.log(`Total unique articles found: ${uniqueLinks.length}`);
  
  // Format links (clean tracking params if any)
  const cleanedLinks = uniqueLinks.map(link => {
    try {
      const u = new URL(link);
      return u.origin + u.pathname;
    } catch (e) {
      return link;
    }
  });
  
  const finalLinks = [...new Set(cleanedLinks)];
  console.log(`Total unique cleaned articles: ${finalLinks.length}`);

  // Save to JSON
  fs.writeFileSync('articles.json', JSON.stringify(finalLinks, null, 2));
  console.log('Saved articles.json successfully!');

  await browser.close();
})();
