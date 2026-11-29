import { isRecord } from '../lib/json.ts';

/** GitHub transport fixture for the public Blob query; mutations remain separate. */
export function sourceQuery(body: unknown, lookup: (revision: string, path: string) => string | undefined): Response | undefined {
  if (!isRecord(body) || typeof body['query'] !== 'string' || !body['query'].startsWith('query FoundrySources')) return undefined;
  const fields: Record<string, object> = {};
  for (const match of body['query'].matchAll(/(f\d+):object\(expression:("(?:\\.|[^"\\])*")\)/gu)) {
    const expression: unknown = JSON.parse(match[2] ?? 'null');
    if (typeof expression !== 'string' || !match[1]) throw new Error('Invalid source query.');
    const revision = expression.slice(0, 40), path = expression.slice(41), text = lookup(revision, path);
    if (text === undefined) throw new Error('Missing fixture source ' + path);
    fields[match[1]] = { text, byteSize: Buffer.byteLength(text), isBinary: false, isTruncated: false };
  }
  if (!Object.keys(fields).length) throw new Error('No source fields requested.');
  return Response.json({ data: { repository: fields } });
}
