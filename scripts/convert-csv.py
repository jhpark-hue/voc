#!/usr/bin/env python3
"""
VOC CSV 파일을 RAG 임포트용 JSON 형식으로 변환합니다.
지원 컬럼 (Parquet 규격과 동일):
  필수: 민원내용, 회신내용
  선택: 민원일련번호, 민원제목명, 민원담당부서, 민원유형대분류, 민원유형중분류, 민원유형소분류, 민원유형, 민원접수일자
인코딩: UTF-8, EUC-KR, CP949 자동 감지
"""
import sys
import json
import os
import io

TITLE_MAX = 500
CONTENT_MAX = 10000
RESPONSE_MAX = 10000

REQUIRED_COLS = ['민원내용', '회신내용']
OPTIONAL_COLS = [
    '민원일련번호', '민원제목명', '민원담당부서',
    '민원유형', '민원유형대분류', '민원유형중분류', '민원유형소분류',
    '민원접수일자'
]

ENCODINGS = ['utf-8-sig', 'utf-8', 'euc-kr', 'cp949', 'latin-1']


def detect_encoding(path: str) -> str:
    """파일 인코딩 자동 감지 (chardet 없이 순차 시도)"""
    for enc in ENCODINGS:
        try:
            with open(path, encoding=enc, errors='strict') as f:
                f.read(65536)
            return enc
        except (UnicodeDecodeError, LookupError):
            continue
    return 'utf-8'


def convert_csv_to_json(input_path: str, output_path: str, sample_size: int = 0):
    try:
        import pandas as pd
    except ImportError:
        print(json.dumps({"error": "pandas 패키지가 없습니다. pip install pandas 후 재시도하세요."}))
        sys.exit(1)

    if not os.path.exists(input_path):
        print(json.dumps({"error": f"파일을 찾을 수 없습니다: {input_path}"}))
        sys.exit(1)

    encoding = detect_encoding(input_path)
    sys.stderr.write(f"[convert-csv] 인코딩 감지: {encoding}\n")
    sys.stderr.flush()

    try:
        df = pd.read_csv(input_path, encoding=encoding, low_memory=False, dtype=str)
    except Exception as e:
        print(json.dumps({"error": f"CSV 읽기 오류: {str(e)}"}))
        sys.exit(1)

    cols = list(df.columns)
    sys.stderr.write(f"[convert-csv] 컬럼 목록: {cols}\n")
    sys.stderr.flush()

    for col in REQUIRED_COLS:
        if col not in cols:
            print(json.dumps({"error": f"필수 컬럼 없음: '{col}'", "columns": cols}))
            sys.exit(1)

    mask = (
        df['민원내용'].notna() & df['회신내용'].notna() &
        (df['민원내용'].str.strip() != '') &
        (df['회신내용'].str.strip() != '') &
        (df['민원내용'].str.len() >= 10) &
        (df['회신내용'].str.len() >= 10)
    )
    df = df[mask].reset_index(drop=True)

    if df.empty:
        print(json.dumps({"error": "유효한 데이터가 없습니다. 민원내용·회신내용이 10자 이상인 행이 필요합니다."}))
        sys.exit(1)

    if sample_size > 0:
        df = df.iloc[:sample_size]

    empty_col = pd.Series([''] * len(df))

    def col(name):
        return df[name] if name in df.columns else empty_col

    chunk_records = pd.DataFrame({
        'petition_number': col('민원일련번호').fillna('').astype(str),
        'title':           col('민원제목명').fillna('제목없음').astype(str).str[:TITLE_MAX],
        'department':      col('민원담당부서').fillna('영업기획처').astype(str),
        'voc_type':        col('민원유형').fillna('').astype(str),
        'category_main':   col('민원유형대분류').fillna('').astype(str),
        'category_sub':    col('민원유형중분류').fillna('').astype(str),
        'category_detail': col('민원유형소분류').fillna('').astype(str),
        'content':         df['민원내용'].str.strip().str[:CONTENT_MAX],
        'response':        df['회신내용'].str.strip().str[:RESPONSE_MAX],
        'received_date':   col('민원접수일자').fillna('').astype(str),
    }).to_dict('records')

    output = {
        "total": len(chunk_records),
        "records": chunk_records
    }

    with open(output_path, 'w', encoding='utf-8') as f:
        json.dump(output, f, ensure_ascii=False)

    sys.stderr.write(f"[convert-csv] 변환 완료: {len(chunk_records)}건\n")
    sys.stderr.flush()
    print(json.dumps({"success": True, "total": len(chunk_records), "output": output_path}))


if __name__ == '__main__':
    if len(sys.argv) < 3:
        print(json.dumps({"error": "Usage: convert-csv.py <input.csv> <output.json> [sample_size]"}))
        sys.exit(1)

    input_path = sys.argv[1]
    output_path = sys.argv[2]
    sample_size = int(sys.argv[3]) if len(sys.argv) > 3 else 0

    convert_csv_to_json(input_path, output_path, sample_size)
