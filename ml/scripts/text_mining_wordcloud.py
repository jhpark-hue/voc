#!/usr/bin/env python3
"""
Text Mining Word Cloud Generator
TF-IDF 기반 워드 클라우드 데이터 생성

소프트웨어공학 연구소 (Software Engineering Research Institute)

입력: JSON (stdin) - {"documents": ["text1", "text2", ...]}
출력: JSON (stdout) - {"terms": [{"term": "word", "score": 0.85, "frequency": 10}]}
"""

import sys
import json
import re
import unicodedata
from collections import Counter
from typing import List, Dict, Any, Tuple

try:
    from sklearn.feature_extraction.text import TfidfVectorizer
    import numpy as np
    SKLEARN_AVAILABLE = True
except ImportError:
    SKLEARN_AVAILABLE = False

try:
    import spacy
    SPACY_AVAILABLE = True
    # SpaCy 모델 로드 (전역 변수로 한 번만 로드)
    try:
        nlp = spacy.load('ko_core_news_sm', disable=['ner'])  # NER 비활성화로 속도 향상
        nlp.max_length = 2000000  # 최대 문서 길이 증가
    except Exception as e:
        print(f"[spacy] Warning: Failed to load ko_core_news_sm: {e}", file=sys.stderr)
        SPACY_AVAILABLE = False
        nlp = None
except ImportError:
    SPACY_AVAILABLE = False
    nlp = None

# 한국어 불용어 리스트
KOREAN_STOPWORDS = {
    '이', '그', '저', '것', '수', '등', '및', '에', '의', '를', '을', '가', '이', '은', '는',
    '에서', '으로', '로', '와', '과', '도', '더', '만', '에게', '께서', '부터', '까지',
    '하다', '되다', '있다', '없다', '이다', '아니다', '같다', '싶다',
    '위해', '때문', '대한', '통해', '따른', '위한', '관련', '대해',
    '경우', '경우에', '때', '중', '간', '내', '외', '좀', '그리고', '또는', '그러나',
    '하는', '되는', '있는', '없는', '한', '할', '될', '될수', '수있',
    '입니다', '합니다', '습니다', '있습니다', '없습니다',
    '이런', '그런', '저런', '어떤', '어느', '무슨',
    '그래서', '그러면', '그러므로', '따라서', '즉', '또한',
    '주세요', '해주', '해주세요', '바랍니다', '부탁', '감사',
    '안녕하세요', '반갑습니다', '감사합니다',
}

# 인사말 패턴 (문서 시작 부분 제거 대상)
# 띄어쓰기 있는 경우와 없는 경우 모두 처리
GREETING_PATTERNS = [
    r'안녕\s*하세요',
    r'안녕\s*하십니까',
    r'반갑\s*습니다',
    r'감사\s*(드립니다|합니다|드려요|해요|습니다)',
    r'고맙\s*습니다',
    r'수고\s*(하세요|하십시오|많으세요)',
    r'좋은\s*하루\s*(되세요|되십시오|보내세요)',
    r'항상\s*건강하세요',
    r'(안녕히\s*계세요|안녕히\s*가세요)',
]

# 민원 마지막 서술어 패턴 (제거 대상)
# 예: '부탁합니다', '문의 드립니다', '요청 드립니다', '검토 부탁 드립니다' 등
# 띄어쓰기 있는 경우와 없는 경우 모두 처리
CLOSING_PHRASE_PATTERNS = [
    r'부탁\s*(드립니다|합니다|드려요|해요|드림|함)',
    r'(문의|요청|질문|확인)\s*(드립니다|합니다|드려요|해요|드림|함)',
    r'(검토|확인|처리|답변|회신|알려|알려주)\s*부탁\s*(드립니다|합니다|드려요|해요|드림|함)',
    r'(감사|고맙)\s*(드립니다|합니다|드려요|해요|습니다)',
    r'바랍니다',
    r'주시기\s*바랍니다',
    r'(해\s*주시|해\s*주세요|부탁\s*드립니다)',
    r'(알려|답변|회신)\s*(주시기|주세요)\s*바랍니다',
    r'(연락|회신|확인)\s*(주시기|주세요|바랍니다)',
    r'(의견|답변|결과|검토)\s*(주시면|주시기)\s*바랍니다',
    r'(해\s*주시면|해\s*주시기)\s*감사하겠습니다',
]

# SpaCy 기반 인사말 감지용 키워드 (lemma)
GREETING_LEMMAS = {'안녕하다', '반갑다', '감사하다', '고맙다', '수고하다'}

# SpaCy 기반 서술어 감지용 키워드 (lemma)
CLOSING_LEMMAS = {'부탁하다', '요청하다', '문의하다', '검토하다', '바라다', '주다', '알리다', '답변하다', '회신하다', '확인하다'}

# 정규식 패턴 사전 컴파일 (성능 최적화)
COMPILED_GREETING_PATTERNS = [re.compile(pattern, re.IGNORECASE) for pattern in GREETING_PATTERNS]
COMPILED_CLOSING_PATTERNS = [re.compile(pattern, re.IGNORECASE) for pattern in CLOSING_PHRASE_PATTERNS]


def normalize_text(text: str) -> str:
    """텍스트 정규화: NFKC 정규화, 공백 정리, zero-width 문자 제거"""
    # Unicode 정규화
    text = unicodedata.normalize('NFKC', text)
    # Zero-width 문자 제거
    text = re.sub(r'[\u200b-\u200d\ufeff]', '', text)
    # 연속된 공백을 하나로
    text = re.sub(r'\s+', ' ', text)
    return text.strip()


def is_greeting_sentence(sent_text: str, doc_obj=None) -> bool:
    """
    문장이 인사말인지 판단
    - 정규식 패턴 매칭
    - SpaCy 사용 가능시 품사 태깅 결과 활용
    """
    # 정규식 패턴 매칭
    for pattern in COMPILED_GREETING_PATTERNS:
        if pattern.search(sent_text):
            return True
    
    # SpaCy 사용 가능시 형태소 분석
    if doc_obj is not None and SPACY_AVAILABLE:
        # 짧은 문장 (<10 토큰)이고 인사 관련 동사/형용사가 있는 경우
        tokens = [token for token in doc_obj if not token.is_punct and not token.is_space]
        if len(tokens) <= 10:
            for token in tokens:
                if token.lemma_ in GREETING_LEMMAS and token.pos_ in ['VERB', 'ADJ']:
                    return True
    
    return False


def is_closing_sentence(sent_text: str, doc_obj=None) -> bool:
    """
    문장이 마지막 서술어(요청/부탁)인지 판단
    - 정규식 패턴 매칭
    - SpaCy 사용 가능시 품사 태깅 결과 활용
    - 핵심 내용이 포함된 문장은 보존
    """
    # SpaCy 사용 가능시 형태소 분석으로 핵심 내용 확인
    if doc_obj is not None and SPACY_AVAILABLE:
        tokens = [t for t in doc_obj if not t.is_punct and not t.is_space]
        nouns = [t for t in tokens if t.pos_ in ['NOUN', 'PROPN']]
        
        # 명사가 3개 이상이거나 명사 비율이 40% 이상이면 핵심 내용으로 판단하여 보존
        if len(nouns) >= 3 or (len(tokens) > 0 and len(nouns) / len(tokens) >= 0.4):
            return False
        
        # 요청/부탁 관련 동사 확인
        has_closing_verb = False
        for token in doc_obj:
            if token.lemma_ in CLOSING_LEMMAS and token.pos_ == 'VERB':
                has_closing_verb = True
                break
        
        # 요청 동사가 있고 문장이 짧으면 (<8 토큰) 서술어로 판단
        if has_closing_verb and len(tokens) <= 8:
            return True
    
    # 정규식 패턴 매칭 - 단, 핵심 명사가 없는 짧은 문장만
    # 문장이 매우 짧은 경우에만 (<20자) 패턴 매칭으로 제거
    if len(sent_text) <= 20:
        for pattern in COMPILED_CLOSING_PATTERNS:
            if pattern.search(sent_text):
                return True
    
    return False


def trim_greeting_from_sentence(sent_text: str) -> str:
    """
    문장 시작 부분의 인사말만 제거하고 나머지 내용은 보존
    예: "안녕하세요 설계검토 문의 드립니다" → "설계검토 문의 드립니다"
    """
    # 문장 시작 부분의 인사말 패턴 찾기 (start-anchored)
    for pattern in COMPILED_GREETING_PATTERNS:
        # 패턴을 문장 시작에만 매칭하도록 수정
        start_anchored_pattern = re.compile('^' + pattern.pattern, re.IGNORECASE)
        match = start_anchored_pattern.search(sent_text)
        if match:
            # 인사말 부분을 제거하고 나머지 반환
            remaining = sent_text[match.end():].strip()
            # 시작 부분의 구두점 제거 (. , ! ? 등)
            remaining = remaining.lstrip('.,!?;: ')
            # 남은 내용이 있으면 반환, 없으면 빈 문자열
            if remaining:
                return remaining
    
    return sent_text  # 인사말이 없으면 원본 반환


def enhanced_preprocess_korean_text(text: str) -> str:
    """
    한국어 텍스트 고급 전처리 함수
    - 텍스트 정규화 (Unicode, 공백)
    - 인사말 감지 및 제거 (문서 시작 부분, 혼합 문장에서는 인사말만 trim)
    - 서술어 감지 및 제거 (문서 끝 부분)
    - SpaCy 형태소 분석기와 정규식 패턴 결합
    - 띄어쓰기 있는 경우와 없는 경우 모두 처리
    
    Args:
        text: 원본 텍스트
        
    Returns:
        전처리된 텍스트
    """
    if not text or not text.strip():
        return ""
    
    # 1. 텍스트 정규화
    text = normalize_text(text)
    
    # SpaCy 사용 불가능시 기존 remove_closing_phrases 사용
    if not SPACY_AVAILABLE or nlp is None:
        return remove_closing_phrases_legacy(text)
    
    try:
        # 2. SpaCy로 문장 분할
        doc = nlp(text)
        sentences = list(doc.sents)
        
        if not sentences:
            return text
        
        # 3. 인사말 제거 (첫 1-2 문장 처리)
        processed_sentences = []
        greeting_phase = True
        
        for i, sent in enumerate(sentences):
            sent_text = sent.text.strip()
            
            # 인사말 처리 단계 (처음 2문장)
            if greeting_phase and i < 2:
                # 인사말이 있는지 확인
                if is_greeting_sentence(sent_text, sent):
                    # 인사말만 제거하고 나머지 내용 보존
                    trimmed = trim_greeting_from_sentence(sent_text)
                    if trimmed:
                        # 남은 내용이 있으면 추가
                        processed_sentences.append(trimmed)
                        greeting_phase = False  # 내용이 시작되었으므로 인사말 단계 종료
                    # 남은 내용이 없으면 문장 전체가 인사말이므로 제거 (continue)
                else:
                    # 인사말이 아닌 문장을 만나면 그대로 추가하고 인사말 단계 종료
                    processed_sentences.append(sent_text)
                    greeting_phase = False
            else:
                # 인사말 단계가 끝났으면 모든 문장 추가 (서술어 제거는 나중에)
                processed_sentences.append(sent_text)
        
        if not processed_sentences:
            return ""
        
        # 4. 서술어 제거 (마지막 1-2 문장 검사)
        # 문장을 다시 SpaCy로 파싱하여 형태소 분석
        final_sentences = processed_sentences
        trimmed_count = 0
        
        for i in range(len(final_sentences) - 1, -1, -1):
            if trimmed_count >= 2:  # 마지막 2문장만 검사
                break
            
            sent_text = final_sentences[i]
            # 간단한 SpaCy 분석으로 형태소 정보 얻기
            sent_doc = nlp(sent_text)
            
            if is_closing_sentence(sent_text, sent_doc):
                # 서술어 문장 제거
                final_sentences.pop(i)
                trimmed_count += 1
            else:
                # 서술어가 아닌 문장을 만나면 중단
                break
        
        if not final_sentences:
            return ""
        
        # 5. 문장 조립
        cleaned_text = ' '.join(final_sentences)
        
        # 6. 추가 정리: 마지막 마침표/공백 제거
        cleaned_text = cleaned_text.rstrip('., \t\n')
        
        return cleaned_text
        
    except Exception as e:
        # SpaCy 처리 실패시 폴백
        print(f"[preprocess] SpaCy processing failed: {e}, falling back to regex", file=sys.stderr)
        return remove_closing_phrases_legacy(text)


def remove_closing_phrases_legacy(text: str) -> str:
    """
    민원 텍스트에서 마지막 서술어 패턴 제거 (레거시, 폴백용)
    예: '부탁합니다', '문의 드립니다', '요청 드립니다' 등
    """
    # 각 패턴에 대해 텍스트 끝부분에서 제거
    cleaned_text = text.strip()
    
    # 인사말 패턴 제거 (시작 부분)
    for pattern in COMPILED_GREETING_PATTERNS:
        # 텍스트 시작에서 패턴 찾아 제거
        cleaned_text = pattern.sub('', cleaned_text, count=1).strip()
    
    # 서술어 패턴 제거 (끝 부분)
    for pattern in COMPILED_CLOSING_PATTERNS:
        # 텍스트 끝에서 패턴 찾아 제거
        cleaned_text = re.sub(pattern.pattern + r'\.?\s*$', '', cleaned_text, flags=re.IGNORECASE)
    
    # 마지막에 남은 마침표나 공백 제거
    cleaned_text = cleaned_text.rstrip('., \t\n')
    
    return cleaned_text


def remove_closing_phrases(text: str) -> str:
    """
    민원 텍스트 전처리 메인 함수
    enhanced_preprocess_korean_text를 사용하여 인사말과 서술어 제거
    """
    return enhanced_preprocess_korean_text(text)


def korean_tokenizer(text: str) -> List[str]:
    """
    간단한 한국어 토큰화 함수
    - 한글, 영문, 숫자만 추출
    - 2글자 이상만 유지
    """
    # 한글, 영문, 숫자만 추출
    tokens = re.findall(r'[가-힣a-zA-Z0-9]+', text)
    
    # 2글자 이상, 불용어 제거, 숫자만 있는 것 제거
    filtered_tokens = []
    for token in tokens:
        if len(token) >= 2 and token not in KOREAN_STOPWORDS:
            # 숫자만 있는 토큰 제거
            if not token.isdigit():
                filtered_tokens.append(token.lower())
    
    return filtered_tokens


def extract_bigrams(tokens: List[str]) -> List[str]:
    """2-gram 추출"""
    bigrams = []
    for i in range(len(tokens) - 1):
        bigram = f"{tokens[i]} {tokens[i+1]}"
        bigrams.append(bigram)
    return bigrams


def tfidf_wordcloud(documents: List[str], max_features: int = 50) -> List[Dict[str, Any]]:
    """
    TF-IDF 기반 워드 클라우드 데이터 생성
    """
    if not SKLEARN_AVAILABLE:
        raise ImportError("scikit-learn is not installed")
    
    if not documents or len(documents) == 0:
        return []
    
    # 문서 전처리 및 토큰화
    tokenized_docs = []
    all_tokens = []
    for doc in documents:
        # 마지막 서술어 제거
        cleaned_doc = remove_closing_phrases(doc)
        tokens = korean_tokenizer(cleaned_doc)
        all_tokens.extend(tokens)
        tokenized_docs.append(' '.join(tokens))
    
    if not tokenized_docs or all(' ' not in doc for doc in tokenized_docs):
        # 모든 문서가 비어있거나 토큰이 하나뿐인 경우
        # 단순 빈도 기반 처리
        return frequency_wordcloud(documents, max_features)
    
    try:
        # TF-IDF 벡터화 (1-gram, 2-gram)
        vectorizer = TfidfVectorizer(
            tokenizer=lambda x: x.split(),  # 이미 토큰화됨
            lowercase=False,
            ngram_range=(1, 2),
            max_features=max_features * 2,
            min_df=1,
            max_df=0.95,
        )
        
        tfidf_matrix = vectorizer.fit_transform(tokenized_docs)
        feature_names = vectorizer.get_feature_names_out()
        
        # 각 용어의 평균 TF-IDF 점수 계산
        mean_tfidf = np.asarray(tfidf_matrix.mean(axis=0)).flatten()
        
        # 빈도 계산
        freq_counter = Counter(all_tokens)
        
        # 2-gram 빈도도 계산
        for doc in tokenized_docs:
            tokens_list = doc.split()
            bigrams = extract_bigrams(tokens_list)
            for bigram in bigrams:
                freq_counter[bigram] += 1
        
        # 용어-점수 쌍 생성
        term_scores = []
        for idx, term in enumerate(feature_names):
            score = mean_tfidf[idx]
            frequency = freq_counter.get(term, 1)
            
            if score > 0:  # 점수가 0보다 큰 것만
                term_scores.append({
                    'term': term,
                    'score': float(score),
                    'frequency': int(frequency)
                })
        
        # 점수로 정렬하고 상위 N개 선택
        term_scores.sort(key=lambda x: x['score'], reverse=True)
        top_terms = term_scores[:max_features]
        
        # 점수 정규화 (0-1)
        if top_terms:
            max_score = max(t['score'] for t in top_terms)
            min_score = min(t['score'] for t in top_terms)
            score_range = max_score - min_score
            
            if score_range > 0:
                for term in top_terms:
                    term['score'] = (term['score'] - min_score) / score_range
            else:
                for term in top_terms:
                    term['score'] = 1.0
        
        return top_terms
    
    except Exception as e:
        print(f"TF-IDF error: {e}", file=sys.stderr)
        # 폴백: 빈도 기반 처리
        return frequency_wordcloud(documents, max_features)


def frequency_wordcloud(documents: List[str], max_features: int = 50) -> List[Dict[str, Any]]:
    """
    빈도 기반 워드 클라우드 데이터 생성 (폴백)
    """
    all_tokens = []
    
    for doc in documents:
        # 마지막 서술어 제거
        cleaned_doc = remove_closing_phrases(doc)
        tokens = korean_tokenizer(cleaned_doc)
        all_tokens.extend(tokens)
        
        # 2-gram도 추가
        bigrams = extract_bigrams(tokens)
        all_tokens.extend(bigrams)
    
    if not all_tokens:
        return []
    
    # 빈도 계산
    freq_counter = Counter(all_tokens)
    most_common = freq_counter.most_common(max_features)
    
    # 정규화
    max_freq = most_common[0][1] if most_common else 1
    
    results = []
    for term, freq in most_common:
        results.append({
            'term': term,
            'score': freq / max_freq,
            'frequency': freq
        })
    
    return results


def main():
    """메인 함수"""
    try:
        # stdin에서 JSON 입력 읽기
        input_data = json.load(sys.stdin)
        
        if 'documents' not in input_data:
            raise ValueError("Input must contain 'documents' key")
        
        documents = input_data['documents']
        max_features = input_data.get('max_features', 50)
        
        if not isinstance(documents, list):
            raise ValueError("'documents' must be a list")
        
        # 빈 문서 필터링
        documents = [doc for doc in documents if doc and isinstance(doc, str) and doc.strip()]
        
        if not documents:
            # 빈 결과 반환
            output = {
                'terms': [],
                'totalDocuments': 0,
                'error': None
            }
            print(json.dumps(output, ensure_ascii=False))
            return
        
        # TF-IDF 분석 실행
        if SKLEARN_AVAILABLE:
            terms = tfidf_wordcloud(documents, max_features)
        else:
            terms = frequency_wordcloud(documents, max_features)
        
        # 결과 출력
        output = {
            'terms': terms,
            'totalDocuments': len(documents),
            'error': None
        }
        
        print(json.dumps(output, ensure_ascii=False))
        sys.exit(0)
        
    except Exception as e:
        # 에러 출력
        error_output = {
            'terms': [],
            'totalDocuments': 0,
            'error': str(e)
        }
        print(json.dumps(error_output, ensure_ascii=False))
        sys.exit(1)


if __name__ == '__main__':
    main()
