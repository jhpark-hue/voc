"""CPU-only JSONL prompt benchmark. Outputs may contain personal data: keep private.

Requires psutil. Each input is {id, prompt}; null prompt is a measured no-model
path. This script does not retrieve documents, open gold answers, or score quality.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import threading
import time
import urllib.request

import psutil


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--llama-server', required=True)
    p.add_argument('--model', required=True)
    p.add_argument('--inputs', required=True)
    p.add_argument('--output', required=True)
    p.add_argument('--port', type=int, default=18894)
    p.add_argument('--max-tokens', type=int, default=96)
    args = p.parse_args()
    os.umask(0o077)
    target = Path(args.output)
    if target.exists():
        raise SystemExit('Refusing to mix an existing output with a new timing run')
    target.parent.mkdir(parents=True, exist_ok=True)
    rows = [json.loads(s) for s in Path(args.inputs).read_text().splitlines() if s.strip()]
    if len({r['id'] for r in rows}) != len(rows):
        raise SystemExit('Duplicate input IDs')
    base = f'http://127.0.0.1:{args.port}'

    def request(endpoint, body=None, timeout=300):
        req = urllib.request.Request(base + endpoint,
            data=json.dumps(body).encode() if body is not None else None,
            headers={'Content-Type': 'application/json'})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)

    peak = {'rss': 0, 'pss': 0}
    stop = threading.Event()
    command = [args.llama_server, '--model', args.model, '--host', '127.0.0.1',
        '--port', str(args.port), '--ctx-size', '8192', '--threads', '8',
        '--threads-batch', '8', '--parallel', '1', '--n-gpu-layers', '0',
        '--batch-size', '2048', '--ubatch-size', '2048']
    start = time.perf_counter()
    with open(str(target) + '.server.log', 'w') as log:
        process = subprocess.Popen(command, stdout=log, stderr=log,
            env={**os.environ, 'CUDA_VISIBLE_DEVICES': ''})

        def monitor():
            while not stop.is_set():
                try:
                    proc = psutil.Process(process.pid)
                    peak['rss'] = max(peak['rss'], proc.memory_info().rss)
                    peak['pss'] = max(peak['pss'], getattr(proc.memory_full_info(), 'pss', 0))
                except (psutil.NoSuchProcess, psutil.AccessDenied):
                    pass
                stop.wait(.1)

        thread = threading.Thread(target=monitor, daemon=True)
        thread.start()
        complete = False
        try:
            for _ in range(300):
                if process.poll() is not None:
                    raise RuntimeError('Model server exited')
                try:
                    if request('/health', timeout=2).get('status') == 'ok':
                        break
                except Exception:
                    pass
                time.sleep(1)
            else:
                raise RuntimeError('Model server readiness timeout')
            load_seconds = time.perf_counter() - start
            request('/v1/chat/completions', {'model': 'benchmark',
                'messages': [{'role': 'user', 'content': '한국어로 인사하세요.'}],
                'max_tokens': 8, 'temperature': 0, 'seed': 42})
            with target.open('x') as out:
                for i, row in enumerate(rows):
                    start = time.perf_counter()
                    result = {'id': row['id']}
                    try:
                        if row.get('prompt') is None:
                            result.update(content='', skippedNoCandidates=True,
                                usage={'completion_tokens': 0})
                        else:
                            body = {
                                'model': 'benchmark', 'messages': [{'role': 'user', 'content': row['prompt']}],
                                'max_tokens': args.max_tokens, 'temperature': 0, 'seed': 42}
                            if row.get('responseFormat'):
                                body['response_format'] = row['responseFormat']
                            response = request('/v1/chat/completions', body)
                            choice = response['choices'][0]
                            result.update(content=choice['message']['content'],
                                finishReason=choice.get('finish_reason'), usage=response.get('usage'))
                    except Exception as error:
                        result['error'] = str(error)
                    result['seconds'] = time.perf_counter() - start
                    out.write(json.dumps(result, ensure_ascii=False) + '\n')
                    out.flush()
                    print(json.dumps({'done': i + 1, 'total': len(rows),
                        'seconds': result['seconds'], 'error': result.get('error')}), flush=True)
            complete = True
        finally:
            process.terminate()
            try:
                process.wait(timeout=20)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
            stop.set()
            thread.join()
            metadata = {'complete': complete, 'peakRssBytes': peak['rss'],
                'peakPssBytes': peak['pss'], 'samplingIntervalSeconds': .1,
                'modelSha256': hashlib.file_digest(open(args.model, 'rb'), 'sha256').hexdigest(),
                'inputSha256': hashlib.sha256(Path(args.inputs).read_bytes()).hexdigest(),
                'threads': 8, 'context': 8192, 'batch': 2048, 'ubatch': 2048,
                'gpuLayers': 0, 'seed': 42, 'temperature': 0, 'maxTokens': args.max_tokens,
                'loadSeconds': locals().get('load_seconds'),
                'scope': 'Dedicated process load/warm-up/inference; no-model paths kept separate from model latency'}
            Path(str(target) + '.resources.json').write_text(json.dumps(metadata, indent=2))


if __name__ == '__main__':
    main()
