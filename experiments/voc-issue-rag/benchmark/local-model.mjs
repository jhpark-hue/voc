import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, closeSync, openSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

if (!process.env.VOC_BENCH_DIR) throw Error('Set VOC_BENCH_DIR to a work directory outside the repository');
export const root = resolve(process.env.VOC_BENCH_DIR);
export const embeddingPath = resolve(process.env.VOC_BENCH_MINON ?? join(root, 'models', 'minon.gguf'));
export const qwenPath = join(root, 'models', 'qwen.gguf');
export async function hashFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function localModel({ model, port, name, embedding = false, offlineGpu = false }, work) {
  const wsl = !offlineGpu && process.env.VOC_BENCH_WSL === '1';
  const linuxPath = path => {
    const match = /^([A-Za-z]):[\\/](.*)$/.exec(path);
    if (!match) throw Error('Expected a Windows drive path');
    return '/mnt/' + match[1].toLowerCase() + '/' + match[2].replaceAll('\\', '/');
  };
  const binary = join(root, 'models', offlineGpu ? 'llama-vulkan' : 'llama-b13368', 'llama-server.exe');
  const threads = offlineGpu ? 8 : 4;
  const log = openSync(join(root, name + '.log'), 'w');
  const start = performance.now();
  const args = ['--model', basename(model), '--host', '127.0.0.1', '--port', String(port),
    '--ctx-size', '8192', '--threads', String(threads), '--threads-batch', String(threads), '--parallel', offlineGpu ? '4' : '1',
    '--n-gpu-layers', offlineGpu ? '99' : '0', '--batch-size', '2048', '--ubatch-size', '2048',
    '--poll', '0', '--poll-batch', '0', '--no-webui'];
  if (embedding) args.push('--embedding', '--pooling', 'cls');
  if (!offlineGpu) args.push('--no-cont-batching', '--no-repack');
  const child = wsl
    ? spawn('wsl.exe', ['-d', 'Ubuntu', '--', 'python3', linuxPath(fileURLToPath(new URL('./wsl-model.py', import.meta.url))),
      linuxPath(join(root, 'models', 'llama-linux', 'llama-b13368', 'llama-server')),
      readFileSync(join(root, 'wsl-cache-path.txt'), 'utf8').trim() + (embedding ? '/minon.gguf' : '/qwen.gguf'),
      String(port), embedding ? 'yes' : 'no'], { stdio: ['pipe', 'pipe', log], windowsHide: true })
    : spawn(binary, args, { cwd: dirname(model), stdio: ['ignore', log, log], windowsHide: true,
      env: { ...process.env, OMP_WAIT_POLICY: 'PASSIVE' } });
  closeSync(log);
  let failure;
  child.once('error', error => { failure = error; });
  const monitor = wsl ? child : spawn('powershell.exe', ['-NoProfile', '-Command',
    `while ($item = Get-Process -Id ${child.pid ?? 0} -ErrorAction SilentlyContinue) { [Console]::WriteLine($item.WorkingSet64); Start-Sleep -Milliseconds 100 }`],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  let peakRss = 0, samples = 0, sampleBuffer = '';
  monitor.stdout.setEncoding('utf8').on('data', data => {
    sampleBuffer += data;
    const lines = sampleBuffer.split(/\r?\n/);
    sampleBuffer = lines.pop() ?? '';
    for (const line of lines) {
      let resident;
      try { resident = wsl ? JSON.parse(line).rss : Number(line.trim() || NaN); } catch { continue; }
      if (!Number.isFinite(resident) || resident < 0) continue;
      peakRss = Math.max(peakRss, resident);
      samples++;
    }
  });
  const request = async (endpoint, payload, timeout = embedding ? 90000 : 240000) => {
    const response = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
      ...(payload === undefined ? {} : {
        method: 'POST', body: JSON.stringify(payload), headers: { 'Content-Type': 'application/json' },
      }), signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) throw Error(`Model endpoint ${endpoint} returned HTTP ${response.status}`);
    return response.json();
  };
  try {
    for (;;) {
      if (failure) throw failure;
      if (child.exitCode !== null) throw Error(`llama-server exited with ${child.exitCode}: ${name}.log`);
      if (performance.now() - start > 150000) throw Error('Model server startup timeout');
      try { if ((await request('/health', undefined, 1000)).status === 'ok') break; } catch {}
      await delay(400);
    }
    const startupMs = performance.now() - start;
    const result = await work(request, () => ({ peakRssBytes: peakRss, samples, startupMs }));
    return { result, resources: { peakRssBytes: peakRss, samples, startupMs,
      device: offlineGpu ? 'Vulkan offline indexing' : 'CPU', platform: wsl ? 'WSL Ubuntu' : 'Windows', threads } };
  } finally {
    if (wsl) {
      const closed = child.exitCode === null ? once(child, 'exit').catch(() => {}) : Promise.resolve();
      child.stdin.end();
      await Promise.race([closed, delay(5000)]);
      if (child.exitCode === null) child.kill();
    }
    else {
      child.kill();
      monitor.kill();
    }
  }
}

export async function embeddings(request, texts) {
  const { data } = await request('/v1/embeddings', { model: 'minon', input: texts });
  if (data.length !== texts.length) throw Error('Embedding count mismatch');
  return data.sort((a, b) => a.index - b.index).map(({ embedding }) => {
    const norm = Math.hypot(...embedding);
    if (embedding.length !== 1024 || !Number.isFinite(norm) || norm === 0) throw Error('Invalid MINON vector');
    return Float32Array.from(embedding, value => value / norm);
  });
}

export async function complete(request, prompt, schema, maxTokens) {
  const response = await request('/v1/chat/completions', {
    model: 'qwen2.5-3b', messages: [{ role: 'user', content: prompt }],
    max_tokens: maxTokens, seed: 42, temperature: 0, cache_prompt: false,
    response_format: { type: 'json_schema', json_schema: { name: 'prediction', strict: true, schema } },
  });
  const choice = response.choices[0];
  return { text: choice.message.content, truncated: choice.finish_reason === 'length', usage: response.usage };
}
