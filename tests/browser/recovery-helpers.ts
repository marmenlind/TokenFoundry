import type { Page } from '@playwright/test';
import { isRecoveryRecord } from '../../editor/lib/recovery.ts';
import { isUnknownArray } from '../../lib/json.ts';

export async function recoveryCopies(page: Page) {
  const values: unknown = await page.evaluate(() => new Promise<unknown>((resolve, reject) => {
    const request = indexedDB.open('foundry-recovery', 1);
    request.addEventListener('success', () => {
      const db = request.result;
      const read = db.transaction('work', 'readonly').objectStore('work').getAll();
      read.addEventListener('success', () => { const result: unknown = read.result; db.close(); resolve(result); });
      read.addEventListener('error', () => { db.close(); reject(new Error('Could not read recovery copies.')); });
    });
    request.addEventListener('error', () => reject(new Error('Could not open recovery storage.')));
  }));
  if (!isUnknownArray(values) || !values.every(isRecoveryRecord)) throw new Error('Invalid recovery data.');
  return values;
}
