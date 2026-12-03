#!/usr/bin/env python3
"""
Vosk 기반 음성인식 (STT) 스크립트
오디오 파일을 텍스트로 변환합니다.
"""

import sys
import json
import os
from vosk import Model, KaldiRecognizer
import wave

def recognize_speech(audio_file_path, model_path=None):
    """
    음성 파일을 텍스트로 변환
    
    Args:
        audio_file_path: 음성 파일 경로 (WAV 형식)
        model_path: Vosk 모델 경로 (기본값: /app/models/vosk-model-small-ko-0.22)
    
    Returns:
        dict: {"text": "인식된 텍스트", "confidence": 신뢰도}
    """
    
    # 기본 모델 경로 탐색
    if model_path is None:
        possible_paths = [
            os.environ.get('VOSK_MODEL_PATH', ''),
            'models/vosk/vosk-model-ko-0.22',
            '/app/models/vosk/vosk-model-ko-0.22',
            os.path.join(os.path.dirname(__file__), '../../models/vosk/vosk-model-ko-0.22'),
        ]
        
        for path in possible_paths:
            if path and os.path.exists(path):
                model_path = path
                break
    
    # 모델이 없으면 에러
    if not model_path or not os.path.exists(model_path):
        return {
            "text": "",
            "confidence": 0,
            "error": "Vosk model not found. Please download using: bash scripts/download-vosk-model.sh"
        }
    
    try:
        # Vosk 모델 로드
        model = Model(model_path)
        
        # WAV 파일 열기
        wf = wave.open(audio_file_path, "rb")
        
        # 샘플레이트 확인
        if wf.getnchannels() != 1:
            return {
                "text": "",
                "confidence": 0,
                "error": "Audio must be mono channel"
            }
        
        # Recognizer 초기화
        rec = KaldiRecognizer(model, wf.getframerate())
        rec.SetWords(True)
        
        # 음성 인식 수행
        results = []
        while True:
            data = wf.readframes(4000)
            if len(data) == 0:
                break
            if rec.AcceptWaveform(data):
                result = json.loads(rec.Result())
                if result.get('text'):
                    results.append(result)
        
        # 최종 결과
        final_result = json.loads(rec.FinalResult())
        if final_result.get('text'):
            results.append(final_result)
        
        # 전체 텍스트 결합
        full_text = ' '.join([r.get('text', '') for r in results])
        
        # 신뢰도 계산 (평균)
        confidences = []
        for r in results:
            if 'result' in r:
                for word in r['result']:
                    if 'conf' in word:
                        confidences.append(word['conf'])
        
        avg_confidence = sum(confidences) / len(confidences) if confidences else 0
        
        return {
            "text": full_text.strip(),
            "confidence": round(avg_confidence, 2)
        }
        
    except Exception as e:
        return {
            "text": "",
            "confidence": 0,
            "error": str(e)
        }

if __name__ == '__main__':
    if len(sys.argv) < 2:
        print(json.dumps({
            "text": "",
            "confidence": 0,
            "error": "Usage: python stt_vosk.py <audio_file_path> [model_path]"
        }))
        sys.exit(1)
    
    audio_file = sys.argv[1]
    model_path = sys.argv[2] if len(sys.argv) > 2 else None
    
    result = recognize_speech(audio_file, model_path)
    print(json.dumps(result, ensure_ascii=False))
