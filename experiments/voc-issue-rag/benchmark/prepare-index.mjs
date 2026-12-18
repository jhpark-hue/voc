import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { root, embeddingPath, embeddings, hashFile, localModel } from './local-model.mjs';

export const cohort = resolve(process.env.VOC_BENCH_COHORT ?? join(root, 'cohort'));
export const queryHash = 'ff5fc3f3f3a0769e9f4035a572231bea0fef3ecc23c57edecc44ebd7e7541559';
export const referenceHash = '9e2770b47f5d6cd45d655d1c8ad26660600c41973214c8c479c941290faa3674';
export const minonHash = 'b8ead0626a048e17716b3891564f9df3c021d3344fc272581d5c241c7cd2a853';
export const readLines = path => readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line));

async function main() {
  const path = join(cohort, 'references-private.jsonl');
  if (await hashFile(path) !== referenceHash || await hashFile(embeddingPath) !== minonHash) {
    throw Error('Frozen references or MINON weights do not match expected hash');
  }
  const refs = readLines(path);
  if (refs.length !== 1005) throw Error('Expected 1,005 references');
  const offlineGpu = process.argv.includes('--offline-vulkan');
  const progress = join(root, offlineGpu ? 'reference-vectors-vulkan.partial' : 'reference-vectors.partial');
  const partialBytes = existsSync(progress) ? readFileSync(progress).length : 0;
  const completedRows = partialBytes / (1024 * 4);
  if (!Number.isInteger(completedRows) || completedRows > refs.length) throw Error('Damaged embedding checkpoint');
  const meta = await localModel({ model: embeddingPath, name: offlineGpu ? 'minon-index-vulkan' : 'minon-index',
    port: 18895, embedding: true, offlineGpu }, async request => {
    await embeddings(request, ['민원 검색 연결 확인']);
    const started = performance.now();
    for (let i = completedRows; i < refs.length; i += 4) {
      const texts = refs.slice(i, i + 4).map(row => `제목: ${row.title.slice(0, 80)}\n내용: ${row.content.slice(0, 320)}`);
      const vectors = await embeddings(request, texts);
      appendFileSync(progress, Buffer.concat(vectors.map(vector => Buffer.from(vector.buffer))));
      if (i === completedRows || i % 40 === 0 || i + 4 >= refs.length) {
        console.log('MINON references', Math.min(i + 4, refs.length), '/', refs.length);
      }
    }
    const destination = join(root, 'reference-vectors.f32');
    if (existsSync(destination)) throw Error('Refusing to replace existing index');
    renameSync(progress, destination);
    return { referenceRows: refs.length, referenceHash, minonHash, buildMs: performance.now() - started,
      resumedAtRow: completedRows, indexDevice: offlineGpu ? 'Vulkan' : 'CPU' };
  });
  writeFileSync(join(root, 'index-seal.json'), JSON.stringify({ ...meta.result, resources: meta.resources,
    vectorHash: await hashFile(join(root, 'reference-vectors.f32')) }, null, 2), { flag: 'wx' });
}

if (process.argv[1] && new URL(import.meta.url).pathname.endsWith('/prepare-index.mjs') &&
    process.argv[1].endsWith('prepare-index.mjs')) await main();
