import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const maxLen = 120;
const root = new URL('../', import.meta.url).pathname.replace(/^\/(?=[A-Z]:)/u, '');

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    const norm = full.replaceAll('\\', '/');
    if (norm.includes('/build/') || norm.includes('/.gradle/') || norm.includes('/.kotlin/')) continue;
    if (entry.isDirectory()) files.push(...await walk(full));
    else if (entry.isFile() && entry.name.endsWith('.kt')) files.push(full);
  }
  return files;
}

function hasStatementSemicolon(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return false;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (!inString) {
      if (ch === '/' && line[i + 1] === '/') break;
      if (ch === ';') return true;
    }
  }
  return false;
}

const kotlinFiles = await walk(root);
const violations = [];
for (const file of kotlinFiles) {
  const rel = file.replace(root, '').replaceAll('\\', '/');
  if (rel.includes('/generated/')) continue;
  const content = await readFile(file, 'utf8');
  const lines = content.split(/\r?\n/u);
  let inRawString = false;
  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    const trimmed = line.trim();
    const tripleQuotes = (line.match(/"""/gu) || []).length;
    const insideRawString = inRawString;
    if (tripleQuotes % 2 === 1) inRawString = !inRawString;
    const isUrlOrLongLiteral = trimmed.includes('http://') ||
      trimmed.includes('https://') ||
      /"[Mm][0-9\s.,+A-Za-z-]+"/u.test(trimmed) ||
      trimmed.includes('"""') ||
      insideRawString;
    if (line.length > maxLen && !isUrlOrLongLiteral) {
      violations.push(`${rel}:${lineNo} line length ${line.length} > ${maxLen}`);
    }
    if (!insideRawString && hasStatementSemicolon(line)) {
      violations.push(`${rel}:${lineNo} semicolon-chained statement`);
    }
  });
}

if (violations.length) {
  console.error(`Kotlin style check failed (${violations.length} violations):`);
  for (const v of violations.slice(0, 60)) console.error('  ' + v);
  if (violations.length > 60) console.error(`  ... and ${violations.length - 60} more`);
  process.exit(1);
}
console.log(`Kotlin style check passed (${kotlinFiles.length} files).`);
