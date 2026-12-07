// Started by __main__.py: node shoot.mjs <output folder> <JSON list of image names>.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { go, openPage } from './lib.mjs';
import { seed } from './seed.mjs';
import guide from './shots.mjs';
import screens from './shots-screens.mjs';

const shots = { ...guide, ...screens };
const [out, list] = process.argv.slice(2);
const names = JSON.parse(list);
const manifest = JSON.parse(readFileSync(new URL('./manifest.json', import.meta.url)));
const REFERENCE = { width: 360, height: 780 };

let browser;
try {
  // Full Chromium rather than the headless shell: native time fields then follow the French locale.
  browser = await chromium.launch({ channel: 'chromium', args: ['--lang=fr-FR'] });
} catch (error) {
  console.error(`${error.message}\nInstall the browser once: cd scripts/wiki_shots && npx playwright-core install chromium`);
  process.exit(2);
}
const failed = [];
try {
  const setup = await openPage(browser, REFERENCE);
  await seed(setup.page);
  await setup.context.close();
  for (const name of names) {
    const entry = manifest.find((item) => item.name === name);
    const { context, page } = await openPage(browser, { ...REFERENCE, ...entry });
    try {
      await go(page, '/profile', 500);
      const path = join(out, `${name}.png`);
      await shots[name]({ page, snap: Object.assign(() => page.screenshot({ path }), { path }) });
      console.log(`shot ${name}`);
    } catch (error) {
      if (process.env.WIKI_SHOTS_DEBUG) await page.screenshot({ path: join(out, `${name}.failed.png`) });
      failed.push(name);
      console.error(`FAILED ${name}: ${error.message.slice(0, 600)}`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
console.log(`${names.length - failed.length}/${names.length} images written to ${out}`);
if (failed.length) console.error(`Failed: ${failed.join(', ')}`);
process.exit(failed.length ? 1 : 0);
