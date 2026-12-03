#!/usr/bin/env python3
"""
ML 모델 예측 스크립트
Node.js에서 호출하여 부서 분류 결과를 JSON으로 반환
"""

import sys
import json
import pickle
from typing import Dict, Any

def predict_department(text: str) -> Dict[str, Any]:
    """
    텍스트에서 부서를 예측하고 신뢰도를 함께 반환
    """
    try:
        # 학습된 모델 로드
        with open('ml/models/ml_classifier.pkl', 'rb') as f:
            model_data = pickle.load(f)
        
        model = model_data['model']
        vectorizer = model_data['vectorizer']
        
        # 텍스트 벡터화
        text_tfidf = vectorizer.transform([text])
        
        # 예측
        prediction = model.predict(text_tfidf)[0]
        
        # 확률 계산 (신뢰도)
        probabilities = model.predict_proba(text_tfidf)[0]
        max_prob = float(max(probabilities))
        
        # 상위 3개 부서 추천
        top_3_indices = probabilities.argsort()[-3:][::-1]
        top_departments = [
            {
                'department': model.classes_[idx],
                'confidence': float(probabilities[idx])
            }
            for idx in top_3_indices
        ]
        
        return {
            'success': True,
            'department': prediction,
            'confidence': max_prob,
            'topDepartments': top_departments,
            'method': 'ML (Naive Bayes)'
        }
        
    except FileNotFoundError:
        return {
            'success': False,
            'error': 'ML 모델 파일을 찾을 수 없습니다. ml_classifier.pkl이 필요합니다.',
            'department': '영업기획처',
            'confidence': 0.0
        }
    except Exception as e:
        return {
            'success': False,
            'error': f'예측 실패: {str(e)}',
            'department': '영업기획처',
            'confidence': 0.0
        }

if __name__ == "__main__":
    # 명령줄 인자로 텍스트 받기
    if len(sys.argv) < 2:
        result = {
            'success': False,
            'error': '텍스트 입력이 필요합니다.',
            'department': '영업기획처',
            'confidence': 0.0
        }
    else:
        text = sys.argv[1]
        result = predict_department(text)
    
    # JSON 출력
    print(json.dumps(result, ensure_ascii=False))
