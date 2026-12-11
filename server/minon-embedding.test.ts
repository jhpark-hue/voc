import test from 'node:test';
import assert from 'node:assert/strict';
import { MinonEmbedding } from './minon-embedding';

test('MINON requests CPU 1024 vectors without E5 prefixes', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(url, 'http://localhost:11434/api/embed');
      assert.deepEqual(JSON.parse(String(init?.body)), {model:'test-minon',input:['도로 보수','처리 답변'],truncate:false,options:{num_gpu:0}});
      return new Response(JSON.stringify({embeddings:[Array(1024).fill(.1),Array(1024).fill(.2)]}));
    };
    assert.equal((await new MinonEmbedding('http://localhost:11434/','test-minon').embed(['도로 보수','처리 답변'])).length, 2);
  } finally { globalThis.fetch = original; }
});

test('MINON rejects errors, mismatched counts, zero or incompatible vectors', async () => {
  const original = globalThis.fetch;
  try {
    for (const value of [{embeddings:[]},{embeddings:[Array(384).fill(1)]}, {embeddings:[Array(1024).fill(0)]}, {embeddings:[Array(1024).fill('bad')]}]) {
      globalThis.fetch = async () => new Response(JSON.stringify(value));
      await assert.rejects(new MinonEmbedding().embed(['민원']));
    }
    globalThis.fetch = async () => new Response('',{status:503});
    await assert.rejects(new MinonEmbedding().embed(['민원']), /503/);
    assert.deepEqual(await new MinonEmbedding().embed([]), []);
  } finally { globalThis.fetch = original; }
});
