#!/usr/bin/env python3
"""
Coqui TTS 기반 음성합성 (TTS) 스크립트
텍스트를 음성으로 변환합니다.
"""

import sys
import json
import os

def synthesize_speech(text, output_file_path, model_name=None, speaker_wav=None, language='ko'):
    """
    텍스트를 음성으로 변환
    
    Args:
        text: 변환할 텍스트
        output_file_path: 출력 WAV 파일 경로
        model_name: TTS 모델 이름
        speaker_wav: 화자 음성 샘플 (voice cloning용)
        language: 언어 코드
    
    Returns:
        dict: {"success": bool, "output": str, "error": str}
    """
    
    try:
        from TTS.api import TTS
        
        # TTS 모델 경로 설정
        tts_home = os.environ.get('TTS_HOME', '/app/models/tts')
        os.environ['TTS_HOME'] = tts_home
        
        # 기본 모델 사용 (XTTS v2 - 다국어 지원)
        if model_name is None:
            model_name = "tts_models/multilingual/multi-dataset/xtts_v2"
        
        # TTS 초기화
        tts = TTS(model_name)
        
        # 음성 합성
        if speaker_wav:
            # Voice cloning 사용
            tts.tts_to_file(
                text=text,
                speaker_wav=speaker_wav,
                language=language,
                file_path=output_file_path
            )
        else:
            # 기본 음성 사용
            tts.tts_to_file(
                text=text,
                language=language,
                file_path=output_file_path
            )
        
        return {
            "success": True,
            "output": output_file_path,
            "error": ""
        }
        
    except ImportError:
        return {
            "success": False,
            "output": "",
            "error": "TTS package not installed. Install using: pip install TTS==0.22.0"
        }
    except Exception as e:
        return {
            "success": False,
            "output": "",
            "error": str(e)
        }

if __name__ == '__main__':
    if len(sys.argv) < 3:
        print(json.dumps({
            "success": False,
            "output": "",
            "error": "Usage: python tts_coqui.py <text> <output_file_path> [model_name] [speaker_wav] [language]"
        }))
        sys.exit(1)
    
    text = sys.argv[1]
    output_file = sys.argv[2]
    model_name = sys.argv[3] if len(sys.argv) > 3 else None
    speaker_wav = sys.argv[4] if len(sys.argv) > 4 else None
    language = sys.argv[5] if len(sys.argv) > 5 else 'ko'
    
    result = synthesize_speech(text, output_file, model_name, speaker_wav, language)
    print(json.dumps(result, ensure_ascii=False))
