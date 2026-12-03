#!/usr/bin/env python3
import sys
import json
import os
import subprocess

def pip_install(pkg):
    """여러 방법으로 pip 설치 시도. 성공 시 True, 실패 시 (False, 오류메시지) 반환."""
    tmp_target = "/tmp/pip-runtime-packages"
    os.makedirs(tmp_target, exist_ok=True)

    strategies = [
        [sys.executable, "-m", "pip", "install", "--target", tmp_target, "--no-cache-dir", pkg],
        [sys.executable, "-m", "pip", "install", "--break-system-packages", "--no-cache-dir", pkg],
        [sys.executable, "-m", "pip", "install", "--user", "--no-cache-dir", pkg],
        [sys.executable, "-m", "pip", "install", "--no-cache-dir", pkg],
        ["pip3", "install", "--no-cache-dir", pkg],
        ["pip", "install", "--no-cache-dir", pkg],
    ]
    last_err = ""
    for cmd in strategies:
        try:
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
            if result.returncode == 0:
                if tmp_target not in sys.path:
                    sys.path.insert(0, tmp_target)
                return True, ""
            last_err = (result.stderr or result.stdout or "").strip()
        except (FileNotFoundError, subprocess.TimeoutExpired) as e:
            last_err = str(e)
            continue
    return False, last_err

def ensure_packages():
    tmp_target = "/tmp/pip-runtime-packages"
    if os.path.isdir(tmp_target) and tmp_target not in sys.path:
        sys.path.insert(0, tmp_target)

    missing = []
    try:
        import pyarrow
    except ImportError:
        missing.append("pyarrow")
    try:
        import pandas
    except ImportError:
        missing.append("pandas")

    if not missing:
        return

    sys.stderr.write(f"[convert-parquet] 패키지 자동 설치 시도: {missing}\n")
    sys.stderr.flush()

    for pkg in missing:
        ok, err = pip_install(pkg)
        if not ok:
            print(json.dumps({
                "error": (
                    f"'{pkg}' 패키지 설치에 실패했습니다. "
                    f"수동으로 설치해 주세요: pip install {pkg}\n"
                    f"상세 오류: {err}"
                )
            }), flush=True)
            sys.exit(1)
        sys.stderr.write(f"[convert-parquet] '{pkg}' 설치 완료\n")
        sys.stderr.flush()

ensure_packages()

TITLE_MAX = 500
CONTENT_MAX = 2000
RESPONSE_MAX = 2000

def _safe_str(val, max_len: int) -> str:
    s = str(val) if val is not None else ''
    return s[:max_len]

def convert_parquet_to_json(input_path: str, output_path: str, sample_size: int = 0):
    try:
        import pyarrow.parquet as pq
        import pandas as pd
    except ImportError as e:
        print(json.dumps({"error": f"패키지 로드 실패: {str(e)}"}))
        sys.exit(1)

    try:
        pf = pq.ParquetFile(input_path)
    except Exception as e:
        print(json.dumps({"error": f"파일 읽기 오류: {str(e)}"}))
        sys.exit(1)

    all_cols = pf.schema_arrow.names
    required_cols = ['민원내용', '회신내용']
    for col in required_cols:
        if col not in all_cols:
            print(json.dumps({"error": f"필수 컬럼 없음: {col}", "columns": all_cols}))
            sys.exit(1)

    useful_cols = [c for c in [
        '민원일련번호', '민원제목명', '민원담당부서',
        '민원유형', '민원유형대분류', '민원유형중분류', '민원유형소분류',
        '민원내용', '회신내용', '민원접수일자'
    ] if c in all_cols]

    records = []
    batch_size_rows = 50000

    for batch in pf.iter_batches(batch_size=batch_size_rows, columns=useful_cols):
        df = batch.to_pandas()

        mask = (
            df['민원내용'].notna() & df['회신내용'].notna() &
            (df['민원내용'].astype(str).str.strip() != '') &
            (df['회신내용'].astype(str).str.strip() != '') &
            (df['민원내용'].astype(str).str.len() >= 10) &
            (df['회신내용'].astype(str).str.len() >= 10)
        )
        df = df[mask].reset_index(drop=True)

        if df.empty:
            continue

        empty_col = pd.Series([''] * len(df))

        def col(name):
            return df[name] if name in df.columns else empty_col

        chunk_records = pd.DataFrame({
            'petition_number': col('민원일련번호').astype(str),
            'title':           col('민원제목명').astype(str).str[:TITLE_MAX].fillna('제목없음'),
            'department':      col('민원담당부서').astype(str).fillna('영업기획처'),
            'voc_type':        col('민원유형').astype(str).fillna(''),
            'category_main':   col('민원유형대분류').astype(str).fillna(''),
            'category_sub':    col('민원유형중분류').astype(str).fillna(''),
            'category_detail': col('민원유형소분류').astype(str).fillna(''),
            'content':         df['민원내용'].astype(str).str.strip().str[:CONTENT_MAX],
            'response':        df['회신내용'].astype(str).str.strip().str[:RESPONSE_MAX],
            'received_date':   col('민원접수일자').astype(str).fillna(''),
        }).to_dict('records')

        records.extend(chunk_records)

        if sample_size > 0 and len(records) >= sample_size:
            records = records[:sample_size]
            break

    output = {
        "total": len(records),
        "records": records
    }

    with open(output_path, 'w', encoding='utf-8') as f:
        json.dump(output, f, ensure_ascii=False)

    print(json.dumps({"success": True, "total": len(records), "output": output_path}))

if __name__ == '__main__':
    if len(sys.argv) < 3:
        print(json.dumps({"error": "Usage: convert-parquet.py <input.parquet> <output.json> [sample_size]"}))
        sys.exit(1)

    input_path = sys.argv[1]
    output_path = sys.argv[2]
    sample_size = int(sys.argv[3]) if len(sys.argv) > 3 else 0

    convert_parquet_to_json(input_path, output_path, sample_size)
