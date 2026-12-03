#!/usr/bin/env python3
"""
ML 모델 테스트 - 실제 테스트 데이터 150개로 평가
"""

import pickle
import csv
from sklearn.metrics import classification_report, accuracy_score
from collections import defaultdict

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
print("ML 모델 테스트 - 실제 테스트 데이터 평가")
print("=" * 80)
print()

# 1. 학습된 모델 로드
print("📦 학습된 ML 모델 로딩...")
with open('ml_classifier.pkl', 'rb') as f:
    model_data = pickle.load(f)
    
model = model_data['model']
vectorizer = model_data['vectorizer']
model_name = model_data['model_name']
train_accuracy = model_data['accuracy']

print(f"✅ 모델 로드 완료")
print(f"   - 모델: {model_name}")
print(f"   - 학습 시 검증 정확도: {train_accuracy:.2%}")
print()

# 2. 테스트 데이터 로드
print("📊 테스트 데이터 로딩...")

# CP949 인코딩으로 읽기
with open('attached_assets/국토안전관리원_민원데이터_Test_data(정답지)_1759207337998.csv', 'r', encoding='cp949') as f:
    reader = csv.DictReader(f)
    rows = list(reader)
test_texts = []
test_labels = []

for row in rows:
    title = row.get('제목', '').strip()
    content = row.get('문의내용', '').strip()
    correct_dept = normalize_department(row.get('답변부서', ''))
    
    if title and correct_dept:
        text = f"{title} {content}" if content else title
        test_texts.append(text)
        test_labels.append(correct_dept)

print(f"✅ 테스트 데이터 {len(test_texts)}개 로드 완료")
print()

# 3. 예측
print("🤖 ML 모델 예측 중...")
X_test_tfidf = vectorizer.transform(test_texts)
predictions = model.predict(X_test_tfidf)

# 4. 정확도 계산
accuracy = accuracy_score(test_labels, predictions)

print()
print("=" * 80)
print("📈 ML 모델 테스트 결과")
print("=" * 80)
print()

print(f"전체 정확도: {accuracy:.2%} ({sum([1 for p, t in zip(predictions, test_labels) if p == t])}/{len(test_labels)})")
print()

# 5. 부서별 성능
print("부서별 성능:")
print("-" * 80)

department_stats = defaultdict(lambda: {'total': 0, 'correct': 0, 'wrong': 0})
misclassifications = []

for i, (true_label, pred_label) in enumerate(zip(test_labels, predictions)):
    department_stats[true_label]['total'] += 1
    
    if pred_label == true_label:
        department_stats[true_label]['correct'] += 1
    else:
        department_stats[true_label]['wrong'] += 1
        misclassifications.append({
            'index': i + 1,
            'title': test_texts[i][:60] + '...' if len(test_texts[i]) > 60 else test_texts[i],
            'correct': true_label,
            'predicted': pred_label
        })

print(f"{'부서명':<30} {'전체':>8} {'정답':>8} {'오답':>8} {'정확도':>10}")
print("-" * 80)

sorted_depts = sorted(
    department_stats.items(), 
    key=lambda x: x[1]['total'], 
    reverse=True
)

for dept, stats in sorted_depts:
    dept_accuracy = (stats['correct'] / stats['total'] * 100) if stats['total'] > 0 else 0
    print(f"{dept:<30} {stats['total']:>8} {stats['correct']:>8} {stats['wrong']:>8} {dept_accuracy:>9.2f}%")

print("-" * 80)
print()

# 6. 오분류 샘플
if misclassifications:
    print(f"🔍 오분류 샘플 (총 {len(misclassifications)}건 중 15건):")
    print("-" * 80)
    for i, error in enumerate(misclassifications[:15], 1):
        print(f"\n{i}. 제목: {error['title']}")
        print(f"   정답: {error['correct']}")
        print(f"   예측: {error['predicted']}")

print("\n" + "=" * 80)

# 7. 현재 시스템과 비교
print("📊 성능 비교")
print("=" * 80)
print()

current_system_accuracy = 0.52  # 현재 시스템 정확도

print(f"{'시스템':<30} {'정확도':>15} {'비고':>25}")
print("-" * 80)
print(f"{'현재 시스템 (규칙+벡터)':<30} {current_system_accuracy:>14.2%} {'기준선':>25}")
print(f"{f'ML 모델 ({model_name})':<30} {accuracy:>14.2%} {f'+{(accuracy - current_system_accuracy):.2%} 향상':>25}")
print("-" * 80)
print()

improvement = accuracy - current_system_accuracy
if improvement > 0:
    print(f"✅ ML 모델이 현재 시스템보다 {improvement:.2%} 더 높은 정확도를 보였습니다!")
else:
    print(f"⚠️ ML 모델이 현재 시스템보다 {abs(improvement):.2%} 낮은 정확도를 보였습니다.")

print()
print("=" * 80)
print("✅ ML 모델 테스트 완료!")
print("=" * 80)
