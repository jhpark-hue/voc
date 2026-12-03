#!/usr/bin/env python3
"""
머신러닝 기반 부서 분류 모델 학습 및 평가
- TF-IDF 벡터화
- Multiple ML 모델 비교 (SVM, Logistic Regression, Random Forest, Naive Bayes)

소프트웨어공학 연구소 (Software Engineering Research Institute)
"""

import json
import pickle
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.model_selection import train_test_split, cross_val_score
from sklearn.linear_model import LogisticRegression
from sklearn.svm import SVC
from sklearn.ensemble import RandomForestClassifier
from sklearn.naive_bayes import MultinomialNB
from sklearn.metrics import classification_report, accuracy_score, confusion_matrix
import numpy as np

def normalize_department(dept):
    """부서명 정규화"""
    dept = dept.strip()
    
    standard_depts = [
        '기획조정실', '건설안전관리실', '시설성능관리실', '내진성능관리실',
        '건설품질관리실', '건축시설안전실', '건축시설관리실', '시설안전평가실',
        '건설안전평가실', '홍보실', '인사노무실', '건설안전실',
        '사고정보분석실', '건설안전2실', '특수교관리실', 
        '하자심사·분쟁조정위원회사무국', '운영지원실', '건축시설성능실'
    ]
    
    if dept in standard_depts:
        return dept
    
    mapping = {
        '안전진단부': '건설안전관리실',
        '안전관리부': '건설안전관리실',
        '시설안전부': '시설성능관리실',
        '내진평가부': '내진성능관리실',
        '진단평가부': '시설성능관리실',
        '성능평가부': '시설성능관리실',
        '토목안전부': '건설안전관리실',
        '건축안전부': '건축시설안전실',
        '일반민원과': '기획조정실',
        '민원처리과': '기획조정실',
        '기획부': '기획조정실',
        '조정실': '기획조정실',
    }
    
    return mapping.get(dept, dept)

print("=" * 80)
print("ML 기반 부서 분류 모델 학습 및 평가")
print("=" * 80)
print()

# 1. 학습 데이터 로드
print("📊 학습 데이터 로딩...")
with open('training-data-analysis.json', 'r', encoding='utf-8') as f:
    training_data = json.load(f)

texts = []
labels = []

for sample in training_data['samples']:
    text = f"{sample['title']} {sample['content']}"
    dept = normalize_department(sample['department'])
    texts.append(text)
    labels.append(dept)

print(f"✅ 학습 데이터 {len(texts)}개 로드 완료")
print(f"   부서 수: {len(set(labels))}개")
print()

# 2. 데이터 분할 (학습 80%, 검증 20%)
print("📊 데이터 분할 중...")
# Note: stratify 제거 - 일부 부서가 1개 샘플만 있음
X_train, X_val, y_train, y_val = train_test_split(
    texts, labels, test_size=0.2, random_state=42
)
print(f"✅ 학습 세트: {len(X_train)}개")
print(f"✅ 검증 세트: {len(X_val)}개")
print()

# 3. TF-IDF 벡터화
print("🔤 TF-IDF 벡터화 중...")
vectorizer = TfidfVectorizer(
    max_features=1000,
    ngram_range=(1, 2),
    min_df=2,
    sublinear_tf=True
)

X_train_tfidf = vectorizer.fit_transform(X_train)
X_val_tfidf = vectorizer.transform(X_val)
print(f"✅ 벡터 차원: {X_train_tfidf.shape[1]}개 특징")
print()

# 4. 여러 ML 모델 학습 및 평가
models = {
    'Logistic Regression': LogisticRegression(max_iter=1000, C=1.0, random_state=42),
    'SVM (Linear)': SVC(kernel='linear', C=1.0, random_state=42),
    'Random Forest': RandomForestClassifier(n_estimators=100, random_state=42),
    'Naive Bayes': MultinomialNB(alpha=0.1)
}

print("🤖 ML 모델 학습 및 평가...")
print("-" * 80)

results = {}
best_model = None
best_accuracy = 0
best_model_name = ''

for name, model in models.items():
    print(f"\n[{name}]")
    print(f"  학습 중...")
    
    # 학습
    model.fit(X_train_tfidf, y_train)
    
    # 예측
    y_pred = model.predict(X_val_tfidf)
    
    # 평가
    accuracy = accuracy_score(y_val, y_pred)
    
    # Cross-validation (3-fold)
    cv_scores = cross_val_score(model, X_train_tfidf, y_train, cv=3)
    cv_mean = cv_scores.mean()
    cv_std = cv_scores.std()
    
    print(f"  검증 정확도: {accuracy:.2%}")
    print(f"  교차검증 정확도: {cv_mean:.2%} (±{cv_std:.2%})")
    
    results[name] = {
        'accuracy': accuracy,
        'cv_mean': cv_mean,
        'cv_std': cv_std,
        'model': model
    }
    
    if accuracy > best_accuracy:
        best_accuracy = accuracy
        best_model = model
        best_model_name = name

print("\n" + "=" * 80)
print("📈 모델 성능 비교")
print("=" * 80)
print()

print(f"{'모델명':<25} {'검증 정확도':>15} {'교차검증 정확도':>20}")
print("-" * 80)

for name, result in sorted(results.items(), key=lambda x: x[1]['accuracy'], reverse=True):
    print(f"{name:<25} {result['accuracy']:>14.2%} {result['cv_mean']:>13.2%} (±{result['cv_std']:.2%})")

print("-" * 80)
print()

# 5. 최고 성능 모델 상세 분석
print(f"🏆 최고 성능 모델: {best_model_name} ({best_accuracy:.2%})")
print()

y_pred_best = best_model.predict(X_val_tfidf)

print("📊 부서별 성능:")
print(classification_report(y_val, y_pred_best, zero_division=0))

# 6. 모델 및 벡터라이저 저장
print("\n💾 모델 저장 중...")
with open('ml_classifier.pkl', 'wb') as f:
    pickle.dump({
        'model': best_model,
        'vectorizer': vectorizer,
        'model_name': best_model_name,
        'accuracy': best_accuracy,
        'label_set': list(set(labels))
    }, f)

print(f"✅ 모델 저장 완료: ml_classifier.pkl")
print(f"   - 모델: {best_model_name}")
print(f"   - 검증 정확도: {best_accuracy:.2%}")
print()

# 7. 혼동 행렬 분석
print("🔍 주요 오분류 패턴:")
cm = confusion_matrix(y_val, y_pred_best)
unique_labels = sorted(set(y_val))

# 오분류가 많은 케이스 찾기
misclassifications = []
for i, true_label in enumerate(unique_labels):
    for j, pred_label in enumerate(unique_labels):
        if i != j and cm[i][j] > 0:
            misclassifications.append({
                'true': true_label,
                'pred': pred_label,
                'count': cm[i][j]
            })

misclassifications.sort(key=lambda x: x['count'], reverse=True)

for error in misclassifications[:10]:
    print(f"  - {error['true']} → {error['pred']}: {error['count']}건")

print("\n" + "=" * 80)
print("✅ ML 모델 학습 완료!")
print("=" * 80)
