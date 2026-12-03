#!/usr/bin/env python3
"""
답변 학습 데이터 준비 스크립트
API로부터 승인된 피드백 데이터를 가져와 ML 학습 형식으로 변환

소프트웨어공학 연구소 (Software Engineering Research Institute)
"""

import json
import sys
import requests
from typing import List, Dict, Any

def fetch_training_feedbacks(api_url: str = "http://localhost:5000") -> List[Dict[str, Any]]:
    """
    API에서 학습 데이터 가져오기
    """
    try:
        response = requests.get(f"{api_url}/api/training/export")
        response.raise_for_status()
        data = response.json()
        return data.get('samples', [])
    except Exception as e:
        print(f"❌ API 호출 실패: {e}")
        return []

def convert_to_training_format(feedbacks: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    피드백 데이터를 ML 학습 형식으로 변환
    """
    training_data = []
    
    for fb in feedbacks:
        training_data.append({
            'text': fb['text'],
            'department': fb['department'],
            'response': fb['response'],
            'category': fb['category']
        })
    
    return training_data

def save_training_data(data: List[Dict[str, Any]], output_file: str = 'ml/data/response-training-data.json'):
    """
    학습 데이터를 JSON 파일로 저장
    """
    try:
        with open(output_file, 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        print(f"✅ 학습 데이터 저장 완료: {output_file}")
        print(f"   총 {len(data)}개 샘플")
    except Exception as e:
        print(f"❌ 저장 실패: {e}")

def main():
    print("=" * 80)
    print("답변 학습 데이터 준비")
    print("=" * 80)
    print()
    
    # API URL 설정
    api_url = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5000"
    print(f"API URL: {api_url}")
    print()
    
    # 1. 피드백 데이터 가져오기
    print("📥 승인된 피드백 데이터 가져오는 중...")
    feedbacks = fetch_training_feedbacks(api_url)
    
    if not feedbacks:
        print("⚠️  승인된 피드백이 없습니다.")
        print("   관리자 페이지에서 피드백을 승인해주세요.")
        return
    
    print(f"✅ {len(feedbacks)}개 피드백 로드 완료")
    print()
    
    # 2. 학습 형식으로 변환
    print("🔄 학습 데이터 형식으로 변환 중...")
    training_data = convert_to_training_format(feedbacks)
    print(f"✅ 변환 완료")
    print()
    
    # 3. 통계 출력
    print("📊 학습 데이터 통계:")
    departments = {}
    categories = {}
    
    for item in training_data:
        dept = item['department']
        cat = item['category']
        departments[dept] = departments.get(dept, 0) + 1
        categories[cat] = categories.get(cat, 0) + 1
    
    print(f"   부서별 분포:")
    for dept, count in sorted(departments.items(), key=lambda x: x[1], reverse=True):
        print(f"     - {dept}: {count}개")
    
    print(f"\n   카테고리별 분포:")
    for cat, count in sorted(categories.items(), key=lambda x: x[1], reverse=True):
        print(f"     - {cat}: {count}개")
    print()
    
    # 4. 저장
    print("💾 학습 데이터 저장 중...")
    save_training_data(training_data)
    print()
    
    print("=" * 80)
    print("✅ 학습 데이터 준비 완료!")
    print("=" * 80)
    print()
    print("다음 단계:")
    print("  1. ml/data/response-training-data.json 파일 확인")
    print("  2. 기존 training-data.json과 병합 (필요시)")
    print("  3. ML 모델 재학습 실행:")
    print("     python3 ml/scripts/train-aipmp-classifier.py")

if __name__ == "__main__":
    main()
