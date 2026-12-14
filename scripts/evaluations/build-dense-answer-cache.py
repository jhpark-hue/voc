"""Build blind MINON cosine caches against an already-running embeddings server.

The caller must start the same CPU/CLS/F16 server profile as the report. No gold
file is opened. Reference indexing and timed query embedding are kept separate.
"""
import argparse
import hashlib
import json
import os
import time
import urllib.request
from pathlib import Path
import numpy as np

def main():
    p = argparse.ArgumentParser()
    p.add_argument('--cohort', required=True)
    p.add_argument('--output', required=True)
    p.add_argument('--endpoint', required=True)
    p.add_argument('--model-file', required=True)
    a = p.parse_args()
    os.umask(0o077)
    source, target = Path(a.cohort), Path(a.output)
    target.mkdir(parents=True, exist_ok=True)
    if (target/'reference-seal.json').exists():
        raise RuntimeError('Refuse to overwrite a sealed cache')
    read = lambda f: [json.loads(s) for s in (source/f).read_text().splitlines() if s.strip()]
    refs, queries = read('references-private.jsonl'), read('queries-private.jsonl')
    def vector(texts):
        req = urllib.request.Request(a.endpoint.rstrip('/')+'/v1/embeddings',
            data=json.dumps({'input': texts, 'model': 'benchmark'}).encode(),
            headers={'Content-Type': 'application/json'})
        with urllib.request.urlopen(req, timeout=300) as response:
            rows = sorted(json.load(response)['data'], key=lambda r: r['index'])
        values = np.array([r['embedding'] for r in rows], dtype=np.float32)
        if values.shape != (len(texts), 1024) or not np.isfinite(values).all():
            raise RuntimeError('Invalid MINON embedding shape or values')
        norms = np.linalg.norm(values, axis=1, keepdims=True)
        if np.any(norms == 0):
            raise RuntimeError('Zero embedding')
        return values / norms
    vector(['민원 검색 연결 확인'])
    start = time.perf_counter()
    texts = ['제목: '+r['title'][:80]+'\n내용: '+r['content'][:320] for r in refs]
    rv = np.concatenate([vector(texts[i:i+8]) for i in range(0,len(texts),8)])
    index_seconds = time.perf_counter()-start
    first, last, timing = [], [], []
    for q in queries:
        chunks = [q['content'][:400]] + ([q['content'][-400:]] if len(q['content'])>400 else [])
        start = time.perf_counter()
        qv = vector(chunks)
        timing.append({'id':q['id'],'seconds':time.perf_counter()-start,'segments':len(chunks)})
        first.append((qv[0]@rv.T).tolist())
        last.append((qv[-1]@rv.T).tolist() if len(chunks)>1 else [])
    np.save(target/'ref-vectors.npy',rv)
    for name, value in [('dense-first.json',first),('dense-last.json',last),('query-timing.json',timing)]:
        (target/name).write_text(json.dumps(value))
    sha = lambda path: hashlib.file_digest(open(path,'rb'),'sha256').hexdigest()
    (target/'reference-seal.json').write_text(json.dumps({
        'queriesSha256':sha(source/'queries-private.jsonl'),
        'referencesSha256':sha(source/'references-private.jsonl'),
        'modelSha256':sha(a.model_file),'rows':len(refs),'goldOpened':False,
        'querySegments':'first400 + last400 if long; separate cosine pools fused by RRF',
        'referenceIndexSeconds':index_seconds},indent=2))

if __name__ == '__main__':
    main()
