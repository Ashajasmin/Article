import { chromium } from 'playwright';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto('https://www.linkedin.com/in/nksingal/recent-activity/articles/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(5000);
  
  // Scroll down a bit
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(5000);
  
  // Take screenshot
  await page.screenshot({ path: 'newsletter_bottom.png', fullPage: true });
  console.log('Screenshot saved to newsletter_bottom.png');
  await browser.close();
})();
