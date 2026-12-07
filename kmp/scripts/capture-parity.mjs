import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const directory = fileURLToPath(new URL('../test-results/parity/', import.meta.url));
await mkdir(directory, { recursive: true });
const browser = await chromium.launch();
async function click(locator) {
  await locator.waitFor({ state: 'visible' });
  let box, last, stable = 0;
  for (let i = 0; i < 30 && stable < 3; i++) {
    await locator.page().waitForTimeout(50); box = await locator.boundingBox();
    const next = JSON.stringify(box); stable = next === last ? stable + 1 : 0; last = next;
  }
  await locator.page().mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await locator.page().evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
try {
  for (const [name, url] of [['original', 'http://127.0.0.1:5174'], ['kmp', 'http://127.0.0.1:8081/?test']]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(url); await page.getByText('Projects', { exact: true }).waitFor();
    await page.screenshot({ path: `${directory}/${name}-home.png` });
    if (name === 'original') {
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      await page.getByRole('textbox', { name: 'Project name', exact: true }).fill('Parity project');
      await page.getByRole('checkbox', { name: 'Include example tokens' }).check();
      await page.getByRole('dialog').getByRole('button', { name: 'Create', exact: true }).click();
      await page.getByRole('navigation', { name: 'Foundry' }).waitFor();
      await page.screenshot({ path: `${directory}/${name}-tokens.png` });
      for (const label of ['Variants', 'Project', 'Changes', 'Figma']) {
        await page.getByRole('navigation', { name: 'Foundry' }).getByText(label, { exact: true }).click();
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${directory}/${name}-${label.toLowerCase()}.png` });
      }
    } else {
      await click(page.getByRole('button', { name: 'Create', exact: true }));
      await click(page.locator('[id="form-name"]'));
      await page.keyboard.insertText('Parity project');
      await click(page.getByRole('checkbox').first());
      await click(page.locator('[id="dialog-confirm"]'));
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${directory}/${name}-create.png` });
      await page.locator('[id="token-grid"]').waitFor();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${directory}/${name}-tokens.png` });
      for (const label of ['Variants', 'Project', 'Changes', 'Figma']) {
        await click(page.getByRole('tab', { name: label, exact: true }));
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${directory}/${name}-${label.toLowerCase()}.png` });
      }
    }
    await page.close();
  }
} finally { await browser.close(); }
