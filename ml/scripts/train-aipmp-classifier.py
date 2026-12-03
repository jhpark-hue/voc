#!/usr/bin/env python3
"""
AI-PMP VOC 데이터 기반 부서 분류 ML 모델 학습
- 입력: voc_data_output(민원_데이터_학습)_*.csv (민원담당부서 + 민원내용 + 회신내용)
- 출력: ml/models/ml_classifier.pkl
- 모델: TF-IDF + Logistic Regression / SVM / Naive Bayes 비교 후 최고 성능 저장
"""

import sys
import os
import json
import pickle
import pandas as pd
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.model_selection import train_test_split, cross_val_score
from sklearn.linear_model import LogisticRegression
from sklearn.svm import LinearSVC
from sklearn.naive_bayes import ComplementNB
from sklearn.calibration import CalibratedClassifierCV
from sklearn.metrics import classification_report, accuracy_score
from sklearn.pipeline import Pipeline
import warnings
warnings.filterwarnings('ignore')

# ── 경로 설정 ──────────────────────────────────────────────────────────────────
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, '..', '..'))
CSV_PATH = os.path.join(PROJECT_ROOT, 'attached_assets',
    'voc_data_output(민원_데이터_학습)_1773130567481.csv')
MODEL_DIR = os.path.join(PROJECT_ROOT, 'ml', 'models')
MODEL_PATH = os.path.join(MODEL_DIR, 'ml_classifier.pkl')
os.makedirs(MODEL_DIR, exist_ok=True)

# ── AI-PMP 표준 25개 부서 ─────────────────────────────────────────────────────────
AI_PMP_DEPARTMENTS = [
    '감사실', '고객홍보처',
    '전략기획처', '혁신상생처', '재무계약처',
    '인재경영처', '디지털혁신처', '정보보안센터',
    '영업기획처', '영업운영처', '승무처',
    '안전경영처', '산업재난안전처',
    '차량기술처', '시설기술처',
    '운영상황센터', '인재개발원', '운전교육센터',
    '수서승무센터', '부산승무센터', '광주승무센터',
    '수서관리역', '동탄역', '평택지제역',
    '분당IDC',
]
AI_PMP_DEPT_SET = set(AI_PMP_DEPARTMENTS)

# ── 부서명 정규화 ──────────────────────────────────────────────────────────────
DEPT_ALIAS = {
    '정보사업처': '디지털혁신처',
    'IT사업처': '디지털혁신처',
    '정보시스템처': '디지털혁신처',
}

def normalize_dept(name: str) -> str:
    name = str(name).strip()
    if name in AI_PMP_DEPT_SET:
        return name
    return DEPT_ALIAS.get(name, name)

# ── 메인 ───────────────────────────────────────────────────────────────────────
print("=" * 70)
print("  AI-PMP VOC 부서 분류 ML 모델 학습")
print("=" * 70)

# 1. 데이터 로드
print(f"\n[1/6] CSV 로딩: {os.path.basename(CSV_PATH)}")
df = pd.read_csv(CSV_PATH, encoding='utf-8-sig')
print(f"      전체 레코드: {len(df):,}개")
print(f"      컬럼: {list(df.columns)}")

# 2. 전처리
print("\n[2/6] 전처리 중...")
df['민원담당부서'] = df['민원담당부서'].apply(normalize_dept)
df = df[df['민원담당부서'].isin(AI_PMP_DEPT_SET)].copy()

# 텍스트 결합 (제목 + 내용)
df['text'] = (
    df['민원제목명'].fillna('').astype(str) + ' ' +
    df['민원내용'].fillna('').astype(str)
).str.strip()

# 너무 짧은 텍스트 제거
df = df[df['text'].str.len() >= 10].copy()

# 샘플이 2개 미만인 부서 제거 (stratify 불가)
dept_counts_pre = df['민원담당부서'].value_counts()
valid_depts = dept_counts_pre[dept_counts_pre >= 2].index
removed = dept_counts_pre[dept_counts_pre < 2]
if len(removed) > 0:
    print(f"      ⚠ 샘플 부족으로 제외: {dict(removed)}")
df = df[df['민원담당부서'].isin(valid_depts)].copy()

print(f"      유효 레코드: {len(df):,}개")
print(f"      부서 수: {df['민원담당부서'].nunique()}개")
print()
print("      부서별 샘플 수:")
dept_counts = df['민원담당부서'].value_counts()
for dept, cnt in dept_counts.items():
    bar = '█' * min(cnt // 200, 40)
    print(f"        {dept:<18} {cnt:>6,}  {bar}")

# 3. 학습/검증 분할
print("\n[3/6] 데이터 분할 (학습 80% / 검증 20%)...")
texts = df['text'].tolist()
labels = df['민원담당부서'].tolist()

X_train, X_val, y_train, y_val = train_test_split(
    texts, labels, test_size=0.2, random_state=42, stratify=labels
)
print(f"      학습: {len(X_train):,}개 / 검증: {len(X_val):,}개")

# 4. TF-IDF 벡터화 (단어 단위 — 한국어 공백 기준, 속도 우선)
print("\n[4/6] TF-IDF 벡터화 중...")
vectorizer = TfidfVectorizer(
    analyzer='word',
    ngram_range=(1, 2),
    max_features=50000,
    sublinear_tf=True,
    min_df=2,
)
X_train_tfidf = vectorizer.fit_transform(X_train)
X_val_tfidf   = vectorizer.transform(X_val)
print(f"      피처 수: {X_train_tfidf.shape[1]:,}개")

# 5. 모델 학습 및 비교 (빠른 모델만 사용)
print("\n[5/6] 모델 학습 및 비교 중...")
svc = LinearSVC(max_iter=2000, C=1.0, random_state=42)
models = {
    'LinearSVC (calibrated)': CalibratedClassifierCV(svc, cv=3),
    'Complement NB': ComplementNB(alpha=0.1),
}

results = {}
best_model = None
best_accuracy = 0.0
best_name = ''

for name, model in models.items():
    print(f"\n  [{name}]")
    model.fit(X_train_tfidf, y_train)
    y_pred = model.predict(X_val_tfidf)
    acc = accuracy_score(y_val, y_pred)
    print(f"    검증 정확도: {acc:.2%}")
    results[name] = {'accuracy': acc, 'model': model}
    if acc > best_accuracy:
        best_accuracy = acc
        best_model = model
        best_name = name

print(f"\n  ▶ 최고 성능: {best_name} ({best_accuracy:.2%})")

# 6. 상세 리포트
print("\n[6/6] 상세 성능 분석...")
y_pred_best = best_model.predict(X_val_tfidf)
print(classification_report(y_val, y_pred_best, zero_division=0))

# 7. 모델 저장
print(f"\n모델 저장: {MODEL_PATH}")
with open(MODEL_PATH, 'wb') as f:
    pickle.dump({
        'model': best_model,
        'vectorizer': vectorizer,
        'model_name': best_name,
        'accuracy': best_accuracy,
        'label_set': sorted(set(labels)),
        'trained_on': len(texts),
        'version': 'aipmp-v1.0',
    }, f)
print(f"저장 완료: {os.path.getsize(MODEL_PATH) / 1024:.0f} KB")

# 8. 결과 요약
print("\n" + "=" * 70)
print("  학습 완료")
print("=" * 70)
for name, r in sorted(results.items(), key=lambda x: -x[1]['accuracy']):
    mark = '★' if name == best_name else '  '
    print(f"  {mark} {name:<25} {r['accuracy']:.2%}")
print(f"\n  저장 경로: {MODEL_PATH}")
print(f"  학습 샘플: {len(texts):,}개")
print(f"  부서 수:   {len(set(labels))}개")
print("=" * 70)
