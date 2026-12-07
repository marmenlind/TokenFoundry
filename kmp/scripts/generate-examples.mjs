import { mkdir, readFile, writeFile } from 'node:fs/promises';

const examples = await Promise.all(
  ['reference', 'system', 'component'].map(async name => ({
    path: name + '.tokens.json',
    text: await readFile(new URL(`../../examples/${name}.tokens.json`, import.meta.url), 'utf8'),
  })),
);
const exampleKotlin = `package com.lindstruct.foundry.model

fun projectExampleSnapshot(name: String): Snapshot = Snapshot(
    name,
    listOf(
${examples.map(file => `        Source("${file.path}", """${file.text.replaceAll('$', () => "${'$'}")}"""),`).join('\n')}
    ),
)
`;
const directory = new URL('../core/model/build/generated/examples/com/lindstruct/foundry/model/', import.meta.url);
await mkdir(directory, { recursive: true });
await writeFile(new URL('ProjectExample.kt', directory), exampleKotlin);
