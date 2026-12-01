export type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;
export interface JsonObject { [key: string]: JsonValue | undefined }

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return isRecord(value);
}

export function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

export function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (isUnknownArray(value)) return value.every(isJsonValue);
  return isRecord(value) && Object.values(value).every(isJsonValue);
}

export function parseJson(text: string): JsonValue {
  const value: unknown = JSON.parse(text);
  if (!isJsonValue(value)) throw new Error('Expected finite JSON data.');
  return value;
}

export function requireObject(value: JsonValue | undefined, label: string): JsonObject {
  if (!isJsonObject(value)) throw new Error('Expected an object for ' + label + '.');
  return value;
}

export function requireValue<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error('Missing ' + label + '.');
  return value;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error.';
}

function formatUuidBytes(bytes: ArrayLike<number>): string {
  const copy = Array.from({ length: 16 }, (_, index) => bytes[index] ?? 0);
  copy[6] = ((copy[6] ?? 0) & 0x0f) | 0x40;
  copy[8] = ((copy[8] ?? 0) & 0x3f) | 0x80;
  const hex = copy.map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function randomUuid(): string {
  const webCrypto = Reflect.get(globalThis, 'crypto');
  if (webCrypto && typeof webCrypto === 'object') {
    const nativeRandomUuid: unknown = Reflect.get(webCrypto, 'randomUUID');
    if (typeof nativeRandomUuid === 'function') {
      const value: unknown = Reflect.apply(nativeRandomUuid, webCrypto, []);
      if (typeof value === 'string') return value;
    }
    const getRandomValues: unknown = Reflect.get(webCrypto, 'getRandomValues');
    if (typeof getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      Reflect.apply(getRandomValues, webCrypto, [bytes]);
      return formatUuidBytes(bytes);
    }
  }
  return formatUuidBytes(Array.from({ length: 16 }, () => Math.floor(Math.random() * 256)));
}
