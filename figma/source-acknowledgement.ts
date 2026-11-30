import { deflateSync, inflateSync, strFromU8 } from 'fflate';
import { utf8Bytes } from '../lib/utf8.ts';
import { isRecord } from '../lib/json.ts';
import { isBundle } from '../integrations/figma/contract.ts';
import type { FigmaBundle } from '../integrations/figma/contract.ts';
import { isOlderReceipt } from '../integrations/figma/submission.ts';
import { deviceFileScope } from './connection.ts';
import type { ConnectionStorage } from './connection.ts';
interface SourceAcknowledgement { bundle: FigmaBundle; receipt: string; workspace: string }
const isBytes = (value: unknown): value is Uint8Array => ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]';
const valid = (value: unknown): value is SourceAcknowledgement => isRecord(value) && isBundle(value['bundle']) && typeof value['receipt'] === 'string' && typeof value['workspace'] === 'string';
async function prefix(figma: ConnectionStorage, workspace: string, create = false) {
  const scope = await deviceFileScope(figma, create);
  if (!scope) return undefined;
  return scope.lookup + ':source-ack:' + workspace + ':';
}
export async function readSourceAcknowledgement(figma: ConnectionStorage, workspace: string): Promise<SourceAcknowledgement | undefined> {
  const base = await prefix(figma, workspace);
  if (!base) return undefined;
  const keys = (await figma.clientStorage.keysAsync?.() ?? []).filter(key => key.startsWith(base));
  const records = await Promise.all(keys.map(async key => {
    const bytes = await figma.clientStorage.getAsync(key);
    if (!isBytes(bytes)) throw new Error('The saved source acknowledgement is damaged. Your source draft is retained.');
    const record: unknown = JSON.parse(strFromU8(inflateSync(bytes)));
    if (!valid(record) || record.workspace !== workspace || key !== base + record.receipt) throw new Error('The source acknowledgement does not match this file.');
    return record;
  }));
  return records.reduce<SourceAcknowledgement | undefined>((latest, record) => !latest || isOlderReceipt(latest.receipt, record.receipt) ? record : latest, undefined);
}
export async function saveSourceAcknowledgement(figma: ConnectionStorage, record: SourceAcknowledgement) {
  const base = await prefix(figma, record.workspace, true);
  if (!base) throw new Error('This file cannot retain source acknowledgements on this device.');
  const key = base + record.receipt;
  await figma.clientStorage.setAsync(key, deflateSync(utf8Bytes(JSON.stringify(record))));
  // Only older receipts are collected; concurrent newer writers keep their keys.
  const obsolete = (await figma.clientStorage.keysAsync?.() ?? []).filter(candidate => candidate.startsWith(base) && candidate !== key && isOlderReceipt(candidate.slice(base.length), record.receipt));
  await Promise.all(obsolete.map(candidate => figma.clientStorage.deleteAsync(candidate).catch(() => undefined)));
}
