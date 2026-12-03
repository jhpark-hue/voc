#!/usr/bin/env python3
"""
Persistent Python ML Bridge Server
Keeps the ML model loaded in memory and processes requests via stdin/stdout
for high-throughput department classification without model loading overhead.
"""

import sys
import json
import pickle
import signal
import threading
from typing import Dict, Any, List, Optional
from concurrent.futures import ThreadPoolExecutor
import os

class MLBridgeServer:
    def __init__(self):
        self.model = None
        self.vectorizer = None
        self.model_loaded = False
        self.executor = ThreadPoolExecutor(max_workers=4)
        self.running = True
        self.request_count = 0
        self.error_count = 0
        
    def load_model(self) -> bool:
        """Load the ML model and vectorizer into memory"""
        model_paths = [
            'ml/models/ml_classifier.pkl',
            './ml/models/ml_classifier.pkl',
            '/app/ml/models/ml_classifier.pkl',
        ]
        
        for path in model_paths:
            if os.path.exists(path):
                try:
                    with open(path, 'rb') as f:
                        model_data = pickle.load(f)
                    
                    self.model = model_data['model']
                    self.vectorizer = model_data['vectorizer']
                    self.model_loaded = True
                    print(f"[ML Bridge] Model loaded from {path}", file=sys.stderr)
                    return True
                except Exception as e:
                    print(f"[ML Bridge] Failed to load from {path}: {e}", file=sys.stderr)
        
        print("[ML Bridge] No model found, using keyword fallback", file=sys.stderr)
        return False
    
    def predict_department(self, text: str) -> Dict[str, Any]:
        """Predict department for a single text"""
        if not self.model_loaded:
            return self.keyword_fallback(text)
        
        try:
            text_tfidf = self.vectorizer.transform([text])
            prediction = self.model.predict(text_tfidf)[0]
            probabilities = self.model.predict_proba(text_tfidf)[0]
            max_prob = float(max(probabilities))
            
            top_indices = probabilities.argsort()[-5:][::-1]
            top_departments = [
                {
                    'department': self.model.classes_[idx],
                    'confidence': float(probabilities[idx])
                }
                for idx in top_indices
            ]
            
            collaborative_depts = [
                d['department'] for d in top_departments[1:]
                if d['confidence'] >= 0.15 and d['department'] != prediction
            ]
            
            return {
                'success': True,
                'department': prediction,
                'confidence': max_prob,
                'topDepartments': top_departments,
                'collaborativeDepartments': collaborative_depts[:3],
                'method': 'Persistent ML Bridge'
            }
            
        except Exception as e:
            self.error_count += 1
            return {
                'success': False,
                'error': str(e),
                'department': '영업기획처',
                'confidence': 0.0,
                'collaborativeDepartments': []
            }
    
    def batch_predict(self, texts: List[str]) -> List[Dict[str, Any]]:
        """Batch predict departments for multiple texts"""
        if not self.model_loaded:
            return [self.keyword_fallback(t) for t in texts]
        
        try:
            texts_tfidf = self.vectorizer.transform(texts)
            predictions = self.model.predict(texts_tfidf)
            probabilities = self.model.predict_proba(texts_tfidf)
            
            results = []
            for i, (pred, probs) in enumerate(zip(predictions, probabilities)):
                max_prob = float(max(probs))
                
                top_indices = probs.argsort()[-3:][::-1]
                collaborative = [
                    self.model.classes_[idx] for idx in top_indices[1:]
                    if probs[idx] >= 0.15 and self.model.classes_[idx] != pred
                ]
                
                results.append({
                    'department': pred,
                    'confidence': max_prob,
                    'collaborativeDepartments': collaborative[:2]
                })
            
            return results
            
        except Exception as e:
            self.error_count += 1
            return [self.keyword_fallback(t) for t in texts]
    
    def keyword_fallback(self, text: str) -> Dict[str, Any]:
        """Keyword-based fallback classification"""
        keywords = {
            '영업기획처': ['운임', '요금', '예매', '할인', '결제', '취소', '환불', '마일리지', '가격', '티켓', 'ktx'],
            '수송관리처': ['열차', '운행', '지연', '시간표', '노선', '정차', '배차', '좌석', '시간', '도착'],
            '시설처': ['승강장', '화장실', '에스컬레이터', '엘리베이터', '시설', '역사', '플랫폼', '환기', '냉난방'],
            '고객서비스처': ['고객', '서비스', '안내', '불만', '친절', '응대', '직원', '상담'],
            '안전관리처': ['안전', '사고', '비상', '대피', '소방', '점검', '위험', '보안'],
            '차량정비처': ['차량', '정비', '고장', '객차', '에어컨', '좌석고장'],
            '경영지원처': ['인사', '채용', '홍보', '광고', '제휴'],
        }
        
        text_lower = text.lower()
        scores = {}
        
        for dept, words in keywords.items():
            score = sum(1 for w in words if w in text_lower)
            if score > 0:
                scores[dept] = score
        
        if scores:
            best_dept = max(scores, key=scores.get)
            best_score = scores[best_dept]
            confidence = min(0.3 + (best_score * 0.1), 0.7)
        else:
            best_dept = '영업기획처'
            confidence = 0.3
        
        return {
            'success': True,
            'department': best_dept,
            'confidence': confidence,
            'collaborativeDepartments': [],
            'method': 'Keyword Fallback'
        }
    
    def handle_request(self, request: Dict[str, Any]) -> Dict[str, Any]:
        """Process a single request"""
        self.request_count += 1
        request_id = request.get('id', 'unknown')
        request_type = request.get('type', 'classify_department')
        content = request.get('content', '')
        
        try:
            if request_type == 'classify_department':
                result = self.predict_department(content)
                result['id'] = request_id
                return result
                
            elif request_type == 'batch_classify':
                if isinstance(content, list):
                    results = self.batch_predict(content)
                    return {
                        'id': request_id,
                        'success': True,
                        'results': results
                    }
                else:
                    return {
                        'id': request_id,
                        'success': False,
                        'error': 'batch_classify requires a list of texts'
                    }
            
            else:
                return {
                    'id': request_id,
                    'success': False,
                    'error': f'Unknown request type: {request_type}'
                }
                
        except Exception as e:
            return {
                'id': request_id,
                'success': False,
                'error': str(e),
                'department': '영업기획처',
                'confidence': 0.0
            }
    
    def run(self):
        """Main server loop - reads requests from stdin, writes responses to stdout"""
        signal.signal(signal.SIGTERM, lambda s, f: self.shutdown())
        signal.signal(signal.SIGINT, lambda s, f: self.shutdown())
        
        self.load_model()
        
        print("ML_BRIDGE_READY", flush=True)
        
        while self.running:
            try:
                line = sys.stdin.readline()
                if not line:
                    break
                
                line = line.strip()
                if not line:
                    continue
                
                request = json.loads(line)
                response = self.handle_request(request)
                
                print(json.dumps(response, ensure_ascii=False), flush=True)
                
            except json.JSONDecodeError as e:
                error_response = {
                    'id': 'error',
                    'success': False,
                    'error': f'Invalid JSON: {str(e)}'
                }
                print(json.dumps(error_response, ensure_ascii=False), flush=True)
                
            except Exception as e:
                error_response = {
                    'id': 'error',
                    'success': False,
                    'error': str(e)
                }
                print(json.dumps(error_response, ensure_ascii=False), flush=True)
        
        print(f"[ML Bridge] Shutting down after {self.request_count} requests ({self.error_count} errors)", file=sys.stderr)
    
    def shutdown(self):
        """Graceful shutdown"""
        self.running = False
        self.executor.shutdown(wait=False)


if __name__ == '__main__':
    server = MLBridgeServer()
    server.run()
