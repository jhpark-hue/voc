import { storage } from "./storage";

interface CategoryData {
  type: string;
  main: string;
  sub: string;
  details: string[];
}

const CATEGORY_HIERARCHY: CategoryData[] = [
  { type: "궁금합니다", main: "결제", sub: "결제내역", details: ["구매이력조회", "영수증 인쇄", "영수증 조회"] },
  { type: "궁금합니다", main: "결제", sub: "결제수단", details: ["간편결제", "개인/법인카드", "결제변경", "기타수단", "현금(영수증)"] },
  { type: "궁금합니다", main: "결제", sub: "기타", details: ["기타"] },
  { type: "궁금합니다", main: "결제", sub: "기타수단", details: ["포인트", "현금(영수증)"] },
  { type: "궁금합니다", main: "결제", sub: "신용/체크", details: ["개인카드", "법인카드"] },
  { type: "궁금합니다", main: "결제", sub: "제휴카드", details: ["레일리지"] },
  { type: "궁금합니다", main: "고객제안", sub: "신규서비스", details: ["기타", "발권과정", "앱/홈페이지", "열차이용", "환불절차"] },
  { type: "궁금합니다", main: "고객제안", sub: "여행상품", details: ["기타", "상품신설"] },
  { type: "궁금합니다", main: "고객제안", sub: "열차관련", details: ["기타", "배차관련", "정차역"] },
  { type: "궁금합니다", main: "고객제안", sub: "운행계획", details: ["배차간격조정/증차요청", "신규정차역"] },
  { type: "궁금합니다", main: "공용역", sub: "공용시설", details: ["기타", "주차장"] },
  { type: "궁금합니다", main: "공용역", sub: "상업시설", details: ["부대업장"] },
  { type: "궁금합니다", main: "공용역", sub: "승강장", details: ["승강장번호", "중련/단편성"] },
  { type: "궁금합니다", main: "기타민원", sub: "재민원", details: ["동일민원", "반복민원", "재민원"] },
  { type: "궁금합니다", main: "기타민원", sub: "특이민원(미처리)", details: ["취하요청"] },
  { type: "궁금합니다", main: "동탄역", sub: "공용시설", details: ["기타", "주차장"] },
  { type: "궁금합니다", main: "동탄역", sub: "상업시설", details: ["부대업장"] },
  { type: "궁금합니다", main: "반환", sub: "기타", details: ["기타"] },
  { type: "궁금합니다", main: "반환", sub: "기타반환", details: ["영업배상"] },
  { type: "궁금합니다", main: "반환", sub: "취소", details: ["미등록 고객", "부분취소", "수수료", "앱 반환", "역 반환"] },
  { type: "궁금합니다", main: "반환", sub: "환불", details: ["결제 수단", "환불 요청", "환불 절차", "환불 확인"] },
  { type: "궁금합니다", main: "발권", sub: "구간변경", details: ["도중하차", "열차내연장", "중간승차"] },
  { type: "궁금합니다", main: "발권", sub: "기타", details: ["기타"] },
  { type: "궁금합니다", main: "발권", sub: "기타발권", details: ["전화발권"] },
  { type: "궁금합니다", main: "발권", sub: "선물하기", details: ["선물절차", "선물조회", "선물환불"] },
  { type: "궁금합니다", main: "발권", sub: "스마트티켓", details: ["선물하기", "타스마트폰"] },
  { type: "궁금합니다", main: "발권", sub: "승차권유형", details: ["스마트티켓", "역창구발권", "자동발매기", "홈티켓"] },
  { type: "궁금합니다", main: "발권", sub: "차내발권", details: ["부가운임", "차내연장"] },
  { type: "궁금합니다", main: "발권", sub: "홈티켓", details: ["자가인쇄", "프린터인쇄"] },
  { type: "궁금합니다", main: "수서관리역", sub: "공용시설", details: ["기타", "주차장", "화장실"] },
  { type: "궁금합니다", main: "수서관리역", sub: "상업시설", details: ["부대업장"] },
  { type: "궁금합니다", main: "앱/홈페이지", sub: "앱", details: ["기능/서비스", "기타", "설정", "앱오류", "전산장애(10.08.)"] },
  { type: "궁금합니다", main: "앱/홈페이지", sub: "홈페이지", details: ["기능/서비스", "기타", "설정", "홈페이지오류"] },
  { type: "궁금합니다", main: "열차", sub: "열차 서비스", details: ["CCTV열람", "검표", "기타", "반려동물", "승무원호출", "유아동반", "차내영상", "특실 서비스"] },
  { type: "궁금합니다", main: "열차", sub: "열차 시설", details: ["객실모니터", "기타", "무선인터넷", "자판기", "좌석", "화장실"] },
  { type: "궁금합니다", main: "열차", sub: "열차 지연", details: ["교통비신청", "기타", "실시간안내부족", "지연보상", "지연자체불만", "지연확인증"] },
  { type: "궁금합니다", main: "열차", sub: "열차 환경", details: ["기타", "냄새", "냉난방", "소란", "소음", "진동", "청결", "혼잡도"] },
  { type: "궁금합니다", main: "예약", sub: "기타", details: ["기타"] },
  { type: "궁금합니다", main: "예약", sub: "명절", details: ["대상자사전등록", "명절승차권", "명절예매공지", "명절예매일정", "명절예매홈페이지", "전화예매"] },
  { type: "궁금합니다", main: "예약", sub: "승차권", details: ["단체승차권", "일반승차권", "입석승차권", "정기승차권", "회수승차권"] },
  { type: "궁금합니다", main: "예약", sub: "예매", details: ["명절", "미등록고객", "여행변경", "예약대기"] },
  { type: "궁금합니다", main: "예약", sub: "예약변경", details: ["여행경로", "인원", "좌석"] },
  { type: "궁금합니다", main: "예약", sub: "조회", details: ["승차권정보", "여행경로", "열차시각/노선", "예발매일정", "운임/요금조회", "인원정보", "좌석정보"] },
  { type: "궁금합니다", main: "유실물", sub: "유실물 관리", details: ["유실물 습득", "유실물 신고"] },
  { type: "궁금합니다", main: "정차역", sub: "공용역", details: ["기타", "승강장", "주차장"] },
  { type: "궁금합니다", main: "정차역", sub: "동탄역", details: ["기타", "대합실", "부대사업장", "주차장", "화장실"] },
  { type: "궁금합니다", main: "정차역", sub: "수서관리역", details: ["기타", "대합실", "부대사업장", "외부구역", "주차장", "화장실"] },
  { type: "궁금합니다", main: "정차역", sub: "평택지제역", details: ["승강장", "주차장"] },
  { type: "궁금합니다", main: "직원", sub: "객실장", details: ["불친절", "업무미흡", "친절"] },
  { type: "궁금합니다", main: "직원", sub: "고객센터", details: ["업무미흡", "응답지연", "친절"] },
  { type: "궁금합니다", main: "직원", sub: "기타", details: ["업무미흡", "친절"] },
  { type: "궁금합니다", main: "직원", sub: "승무원", details: ["불친절", "업무미흡", "친절"] },
  { type: "궁금합니다", main: "직원", sub: "역무원", details: ["업무미흡", "친절"] },
  { type: "궁금합니다", main: "평택지제역", sub: "공용시설", details: ["기타", "주차장"] },
  { type: "궁금합니다", main: "할인", sub: "공공할인", details: ["경로", "국가유공자", "군장병", "기초생활", "기타", "다자녀", "다자녀할인", "모범납세자", "어린이", "유아", "임산부", "장애인", "청소년", "할인유형변경"] },
  { type: "궁금합니다", main: "할인", sub: "기본할인", details: ["매체할인"] },
  { type: "궁금합니다", main: "할인", sub: "기타", details: ["기타"] },
  { type: "궁금합니다", main: "할인", sub: "열차운임", details: ["기타", "무임승차", "부과금", "정기권운임", "할인승차권"] },
  { type: "궁금합니다", main: "할인", sub: "영업할인", details: ["제휴할인", "특가할인"] },
  { type: "궁금합니다", main: "할인", sub: "할인쿠폰", details: ["가입할인", "등급할인", "지연할인", "쿠폰사용방법"] },
  { type: "궁금합니다", main: "회원", sub: "정보 수정", details: ["비밀번호 변경", "회원 가입/탈회", "휴대폰 변경", "휴대폰 인증"] },
  { type: "궁금합니다", main: "회원", sub: "정보 조회", details: ["미등록고객", "비밀번호", "회원번호"] },
  { type: "궁금합니다", main: "회원", sub: "회원 등급", details: ["등급 기준", "실적 조회", "회원 쿠폰"] },
  { type: "궁금합니다", main: "회원", sub: "회원등급", details: ["등급기준", "실적조회", "회원쿠폰"] },
  { type: "궁금합니다", main: "회원", sub: "회원정보", details: ["회원가입/탈회", "회원정보수정", "회원정보조회"] },
  
  { type: "불편했어요", main: "결제", sub: "결제내역", details: ["구매이력조회", "영수증 인쇄", "영수증 조회"] },
  { type: "불편했어요", main: "결제", sub: "결제수단", details: ["간편결제", "개인/법인카드", "결제변경", "결제오류", "기타수단", "현금(영수증)"] },
  { type: "불편했어요", main: "결제", sub: "기타", details: ["기타"] },
  { type: "불편했어요", main: "결제", sub: "기타수단", details: ["포인트", "현금(영수증)"] },
  { type: "불편했어요", main: "결제", sub: "신용/체크", details: ["개인카드", "법인카드"] },
  { type: "불편했어요", main: "결제", sub: "제휴카드", details: ["레일리지"] },
  { type: "불편했어요", main: "고객제안", sub: "신규서비스", details: ["기타", "발권과정", "열차이용", "환불절차"] },
  { type: "불편했어요", main: "고객제안", sub: "여행상품", details: ["기타", "상품신설"] },
  { type: "불편했어요", main: "고객제안", sub: "열차관련", details: ["기타", "배차관련", "정차역"] },
  { type: "불편했어요", main: "고객제안", sub: "운행계획", details: ["배차간격조정/증차요청", "신규정차역"] },
  { type: "불편했어요", main: "공용역", sub: "공용시설", details: ["기타", "대합실", "에스컬레이터/계단", "엘리베이터", "주차장", "화장실"] },
  { type: "불편했어요", main: "공용역", sub: "상업시설", details: ["부대업장", "자판기"] },
  { type: "불편했어요", main: "공용역", sub: "승강장", details: ["승강장번호", "중련/단편성"] },
  { type: "불편했어요", main: "기타민원", sub: "재민원", details: ["동일민원", "반복민원", "재민원"] },
  { type: "불편했어요", main: "기타민원", sub: "특이민원(미처리)", details: ["무고성민원", "취하요청", "폭언(욕설)"] },
  { type: "불편했어요", main: "동탄역", sub: "공용시설", details: ["AI-PMP라운지", "기타", "대합실", "에스컬레이터/계단", "주차장", "화장실"] },
  { type: "불편했어요", main: "동탄역", sub: "상업시설", details: ["부대업장"] },
  { type: "불편했어요", main: "반환", sub: "기타", details: ["기타"] },
  { type: "불편했어요", main: "반환", sub: "기타반환", details: ["영업배상"] },
  { type: "불편했어요", main: "반환", sub: "취소", details: ["미등록 고객", "부분취소", "수수료", "앱 반환", "역 반환", "인터넷 반환"] },
  { type: "불편했어요", main: "반환", sub: "환불", details: ["결제 수단", "영업배상", "환불 요청", "환불 절차", "환불 확인"] },
  { type: "불편했어요", main: "발권", sub: "구간변경", details: ["도중하차", "열차내연장", "중간승차"] },
  { type: "불편했어요", main: "발권", sub: "기타", details: ["기타"] },
  { type: "불편했어요", main: "발권", sub: "기타발권", details: ["전화발권"] },
  { type: "불편했어요", main: "발권", sub: "선물하기", details: ["선물절차", "선물조회", "선물환불"] },
  { type: "불편했어요", main: "발권", sub: "스마트티켓", details: ["선물하기", "타스마트폰"] },
  { type: "불편했어요", main: "발권", sub: "승차권유형", details: ["스마트티켓", "역창구발권", "자동발매기", "홈티켓"] },
  { type: "불편했어요", main: "발권", sub: "차내발권", details: ["부가운임", "차내연장"] },
  { type: "불편했어요", main: "발권", sub: "홈티켓", details: ["자가인쇄", "프린터인쇄"] },
  { type: "불편했어요", main: "수서관리역", sub: "공용시설", details: ["AI-PMP라운지", "기타", "대합실", "에스컬레이터/계단", "엘리베이터", "주차장", "화장실"] },
  { type: "불편했어요", main: "수서관리역", sub: "상업시설", details: ["부대업장", "자판기"] },
  { type: "불편했어요", main: "수서관리역", sub: "승강장", details: ["승강장번호"] },
  { type: "불편했어요", main: "앱/홈페이지", sub: "앱", details: ["기능/서비스", "기타", "설정", "앱오류", "전산장애(10.08.)"] },
  { type: "불편했어요", main: "앱/홈페이지", sub: "홈페이지", details: ["기능/서비스", "기타", "설정", "홈페이지오류"] },
  { type: "불편했어요", main: "열차", sub: "열차 서비스", details: ["CCTV열람", "검표", "기타", "반려동물", "승무원호출", "안내방송", "유아동반", "차내영상", "특실 서비스"] },
  { type: "불편했어요", main: "열차", sub: "열차 시설", details: ["객실모니터", "기타", "무선인터넷", "방송설비", "블라인드", "자판기", "좌석", "출입문", "테이블", "화장실"] },
  { type: "불편했어요", main: "열차", sub: "열차 지연", details: ["교통비신청", "기타", "실시간안내부족", "지연보상", "지연자체불만", "지연확인증"] },
  { type: "불편했어요", main: "열차", sub: "열차 환경", details: ["기타", "냄새", "냉난방", "소란", "소음", "온도(냉난방)", "진동", "청결", "혼잡도"] },
  { type: "불편했어요", main: "예약", sub: "기타", details: ["기타"] },
  { type: "불편했어요", main: "예약", sub: "명절", details: ["대상자사전등록", "명절승차권", "명절예매공지", "명절예매일정", "명절예매홈페이지", "전화예매"] },
  { type: "불편했어요", main: "예약", sub: "승차권", details: ["단체승차권", "일반승차권", "입석승차권", "정기승차권", "회수승차권"] },
  { type: "불편했어요", main: "예약", sub: "예매", details: ["기타", "명절", "미등록고객", "여행변경", "예약대기"] },
  { type: "불편했어요", main: "예약", sub: "예약변경", details: ["여행경로", "인원", "좌석"] },
  { type: "불편했어요", main: "예약", sub: "조회", details: ["승차권정보", "여행경로", "열차시각/노선", "예발매일정", "운임/요금조회", "인원정보", "좌석정보"] },
  { type: "불편했어요", main: "유실물", sub: "기타", details: ["기타"] },
  { type: "불편했어요", main: "유실물", sub: "유실물 관리", details: ["유실물 습득", "유실물 신고"] },
  { type: "불편했어요", main: "정차역", sub: "공용역", details: ["기타", "대합실", "승강장", "에스컬레이터/계단", "엘리베이터", "주차장", "화장실"] },
  { type: "불편했어요", main: "정차역", sub: "동탄역", details: ["기타", "대합실", "부대사업장", "승강장", "주차장", "화장실"] },
  { type: "불편했어요", main: "정차역", sub: "수서관리역", details: ["기타", "대합실", "부대사업장", "승강장", "외부구역", "주차장", "화장실"] },
  { type: "불편했어요", main: "정차역", sub: "평택지제역", details: ["기타", "대합실", "승강장", "에스컬레이터/계단", "엘리베이터", "주차장", "화장실"] },
  { type: "불편했어요", main: "직원", sub: "객실장", details: ["불친절", "업무미흡", "친절"] },
  { type: "불편했어요", main: "직원", sub: "고객센터", details: ["업무미흡", "응답지연", "친절"] },
  { type: "불편했어요", main: "직원", sub: "기타", details: ["불친절", "업무미흡", "친절"] },
  { type: "불편했어요", main: "직원", sub: "승무원", details: ["불친절", "업무미흡", "친절"] },
  { type: "불편했어요", main: "직원", sub: "역무원", details: ["불친절", "업무미흡", "친절"] },
  { type: "불편했어요", main: "평택지제역", sub: "공용시설", details: ["기타", "대합실", "에스컬레이터/계단", "주차장", "화장실"] },
  { type: "불편했어요", main: "평택지제역", sub: "상업시설", details: ["부대업장"] },
  { type: "불편했어요", main: "할인", sub: "공공할인", details: ["경로", "국가유공자", "군장병", "기초생활", "기타", "다자녀", "다자녀할인", "모범납세자", "어린이", "유아", "임산부", "장애인", "청소년", "할인유형변경"] },
  { type: "불편했어요", main: "할인", sub: "기본할인", details: ["매체할인"] },
  { type: "불편했어요", main: "할인", sub: "기타", details: ["기타"] },
  { type: "불편했어요", main: "할인", sub: "열차운임", details: ["기타", "무임승차", "부과금", "정기권운임", "할인승차권"] },
  { type: "불편했어요", main: "할인", sub: "영업할인", details: ["제휴할인", "특가할인"] },
  { type: "불편했어요", main: "할인", sub: "할인쿠폰", details: ["(재)쿠폰지급동의", "가입할인", "등급할인", "지연할인", "쿠폰사용방법"] },
  { type: "불편했어요", main: "회원", sub: "정보 수정", details: ["비밀번호 변경", "회원 가입/탈회", "휴대폰 변경", "휴대폰 인증"] },
  { type: "불편했어요", main: "회원", sub: "정보 조회", details: ["미등록고객", "비밀번호", "회원번호"] },
  { type: "불편했어요", main: "회원", sub: "회원 등급", details: ["등급 기준", "실적 조회", "회원 쿠폰"] },
  { type: "불편했어요", main: "회원", sub: "회원등급", details: ["등급기준", "실적조회", "회원쿠폰"] },
  { type: "불편했어요", main: "회원", sub: "회원정보", details: ["회원가입/탈회", "회원정보수정", "회원정보조회"] },

  { type: "제안합니다", main: "고객제안", sub: "신규서비스", details: ["기타", "발권과정", "앱/홈페이지", "열차이용", "환불절차"] },
  { type: "제안합니다", main: "고객제안", sub: "여행상품", details: ["기타", "상품신설"] },
  { type: "제안합니다", main: "고객제안", sub: "열차관련", details: ["기타", "배차관련", "정차역"] },
  { type: "제안합니다", main: "고객제안", sub: "운행계획", details: ["배차간격조정/증차요청", "신규정차역"] },
  { type: "제안합니다", main: "열차", sub: "열차 서비스", details: ["기타", "반려동물", "승무원호출", "유아동반", "특실 서비스"] },
  { type: "제안합니다", main: "열차", sub: "열차 시설", details: ["객실모니터", "기타", "무선인터넷", "좌석", "화장실"] },
  { type: "제안합니다", main: "열차", sub: "열차 환경", details: ["기타", "냉난방", "소음", "청결", "혼잡도"] },
  { type: "제안합니다", main: "앱/홈페이지", sub: "앱", details: ["기능/서비스", "기타", "설정", "앱오류"] },
  { type: "제안합니다", main: "앱/홈페이지", sub: "홈페이지", details: ["기능/서비스", "기타", "설정"] },
  { type: "제안합니다", main: "할인", sub: "공공할인", details: ["경로", "기타", "다자녀", "어린이", "유아", "임산부", "청소년"] },
  { type: "제안합니다", main: "할인", sub: "열차운임", details: ["기타", "정기권운임"] },
  { type: "제안합니다", main: "할인", sub: "영업할인", details: ["제휴할인", "특가할인"] },
  { type: "제안합니다", main: "할인", sub: "할인쿠폰", details: ["가입할인", "등급할인", "쿠폰사용방법"] },

  { type: "칭찬합니다", main: "직원", sub: "객실장", details: ["업무미흡", "친절"] },
  { type: "칭찬합니다", main: "직원", sub: "고객센터", details: ["응답지연", "친절"] },
  { type: "칭찬합니다", main: "직원", sub: "기타", details: ["친절"] },
  { type: "칭찬합니다", main: "직원", sub: "승무원", details: ["불친절", "친절"] },
  { type: "칭찬합니다", main: "직원", sub: "역무원", details: ["친절"] },
  { type: "칭찬합니다", main: "열차", sub: "열차 서비스", details: ["검표", "기타", "안내방송", "특실 서비스"] },
  { type: "칭찬합니다", main: "열차", sub: "열차 시설", details: ["객실모니터", "기타", "블라인드", "좌석"] },
  { type: "칭찬합니다", main: "열차", sub: "열차 환경", details: ["기타", "냉난방", "소음", "청결", "혼잡도"] },

  { type: "기타", main: "결제", sub: "결제내역", details: ["구매이력조회", "영수증 인쇄", "영수증 조회"] },
  { type: "기타", main: "결제", sub: "결제수단", details: ["간편결제", "개인/법인카드", "결제변경"] },
  { type: "기타", main: "결제", sub: "기타", details: ["기타"] },
  { type: "기타", main: "결제", sub: "기타수단", details: ["포인트", "현금(영수증)"] },
  { type: "기타", main: "결제", sub: "신용/체크", details: ["개인카드", "법인카드"] },
  { type: "기타", main: "결제", sub: "제휴카드", details: ["레일리지"] },
  { type: "기타", main: "기타민원", sub: "재민원", details: ["동일민원", "반복민원", "재민원"] },
  { type: "기타", main: "기타민원", sub: "특이민원(미처리)", details: ["취하요청"] },
  { type: "기타", main: "반환", sub: "기타", details: ["기타"] },
  { type: "기타", main: "반환", sub: "취소", details: ["미등록 고객", "부분취소", "수수료", "앱 반환", "역 반환", "인터넷 반환"] },
  { type: "기타", main: "반환", sub: "환불", details: ["영업배상", "환불 요청", "환불 절차", "환불 확인"] },
  { type: "기타", main: "발권", sub: "구간변경", details: ["열차내연장"] },
  { type: "기타", main: "발권", sub: "기타", details: ["기타"] },
  { type: "기타", main: "발권", sub: "선물하기", details: ["선물절차", "선물조회", "선물환불"] },
  { type: "기타", main: "발권", sub: "스마트티켓", details: ["선물하기", "타스마트폰"] },
  { type: "기타", main: "발권", sub: "승차권유형", details: ["스마트티켓", "홈티켓"] },
  { type: "기타", main: "발권", sub: "차내발권", details: ["부가운임", "차내연장"] },
  { type: "기타", main: "앱/홈페이지", sub: "앱", details: ["기능/서비스", "기타", "설정", "앱오류", "전산장애(10.08.)"] },
  { type: "기타", main: "앱/홈페이지", sub: "홈페이지", details: ["기능/서비스", "기타", "설정"] },
  { type: "기타", main: "열차", sub: "열차 서비스", details: ["CCTV열람", "검표", "기타", "반려동물", "안내방송", "유아동반", "특실 서비스"] },
  { type: "기타", main: "열차", sub: "열차 시설", details: ["객실모니터", "기타", "무선인터넷", "방송설비", "블라인드", "자판기", "좌석", "출입문", "테이블", "화장실"] },
  { type: "기타", main: "열차", sub: "열차 지연", details: ["교통비신청", "기타", "실시간안내부족", "지연보상", "지연자체불만", "지연확인증"] },
  { type: "기타", main: "열차", sub: "열차 환경", details: ["기타", "냄새", "냉난방", "소란", "소음", "진동", "청결", "혼잡도"] },
  { type: "기타", main: "예약", sub: "기타", details: ["기타"] },
  { type: "기타", main: "예약", sub: "명절", details: ["대상자사전등록", "명절승차권", "명절예매일정", "명절예매홈페이지"] },
  { type: "기타", main: "예약", sub: "승차권", details: ["단체승차권", "일반승차권", "입석승차권", "정기승차권", "회수승차권"] },
  { type: "기타", main: "예약", sub: "예매", details: ["명절", "미등록고객", "여행변경", "예약대기"] },
  { type: "기타", main: "예약", sub: "예약변경", details: ["여행경로", "인원", "좌석"] },
  { type: "기타", main: "예약", sub: "조회", details: ["승차권정보", "여행경로", "열차시각/노선", "예발매일정", "운임/요금조회", "인원정보", "좌석정보"] },
  { type: "기타", main: "회원", sub: "정보 수정", details: ["회원 가입/탈회"] },
  { type: "기타", main: "회원", sub: "정보 조회", details: ["비밀번호", "회원번호"] },
  { type: "기타", main: "회원", sub: "회원 등급", details: ["등급 기준", "실적 조회", "회원 쿠폰"] },
  { type: "기타", main: "회원", sub: "회원등급", details: ["등급기준", "회원쿠폰"] },
  { type: "기타", main: "회원", sub: "회원정보", details: ["회원가입/탈회", "회원정보수정", "회원정보조회"] },
];

const PETITION_TYPE_KEYWORDS: Record<string, string[]> = {
  "궁금합니다": ["궁금", "어떻게", "방법", "알고 싶", "문의", "질문", "뭔가요", "언제", "얼마", "가능한가요"],
  "불편했어요": ["불편", "불만", "화가", "짜증", "실망", "안됐", "못했", "안되", "왜", "개선", "고쳐", "문제"],
  "제안합니다": ["제안", "건의", "의견", "좋겠", "하면", "어떨까", "추천", "바람", "요청"],
  "칭찬합니다": ["칭찬", "감사", "좋았", "친절", "만족", "최고", "훌륭", "고마", "잘했", "기분 좋"],
  "기타": [],
};

const MAIN_CATEGORY_KEYWORDS: Record<string, string[]> = {
  "결제": ["결제", "카드", "영수증", "환급", "지불", "페이", "현금", "계좌", "이체"],
  "고객제안": ["제안", "건의", "의견", "아이디어", "개선"],
  "공용역": ["공용역", "역사", "시설"],
  "기타민원": ["재민원", "반복", "동일"],
  "동탄역": ["동탄", "동탄역"],
  "반환": ["반환", "환불", "취소", "배상"],
  "발권": ["발권", "예매", "승차권", "티켓", "구입", "구매"],
  "수서관리역": ["수서", "수서역"],
  "앱/홈페이지": ["앱", "어플", "홈페이지", "웹사이트", "인터넷", "홈티켓", "모바일"],
  "열차": ["열차", "차량", "기차", "객실", "좌석", "소음", "진동", "냉방", "난방", "화장실"],
  "예약": ["예약", "예매", "명절", "좌석"],
  "유실물": ["유실물", "분실", "습득", "잃어버린"],
  "정차역": ["정차역", "역", "승강장"],
  "직원": ["직원", "승무원", "역무원", "객실장", "친절", "불친절", "응대"],
  "평택지제역": ["평택", "지제", "평택지제"],
  "할인": ["할인", "요금", "운임", "쿠폰", "경로", "청소년", "장애인", "국가유공자"],
  "회원": ["회원", "가입", "탈회", "비밀번호", "등급", "마일리지"],
};

export async function initializeCategoriesFromHierarchy(): Promise<void> {
  const existingCategories = await storage.getAllPetitionCategories();
  
  if (existingCategories.length > 10) {
    console.log(`[CategoryInitializer] 이미 ${existingCategories.length}개의 분류 코드가 있습니다. 초기화를 건너뜁니다.`);
    return;
  }

  console.log("[CategoryInitializer] AI-PMP VOC 분류 체계 초기화 시작...");
  
  let sortOrder = 0;
  const createdTypes = new Set<string>();
  const createdMainCombos = new Set<string>();
  const createdSubCombos = new Set<string>();

  for (const item of CATEGORY_HIERARCHY) {
    const { type, main, sub, details } = item;

    if (!createdTypes.has(type)) {
      await storage.createPetitionCategory({
        level: "type",
        code: type,
        name: type,
        keywords: PETITION_TYPE_KEYWORDS[type] || null,
        sortOrder: String(sortOrder++),
      });
      createdTypes.add(type);
    }

    const mainKey = `${type}|${main}`;
    if (!createdMainCombos.has(mainKey)) {
      await storage.createPetitionCategory({
        level: "main",
        code: main,
        name: main,
        parentCode: type,
        keywords: MAIN_CATEGORY_KEYWORDS[main] || null,
        sortOrder: String(sortOrder++),
      });
      createdMainCombos.add(mainKey);
    }

    const subKey = `${type}|${main}|${sub}`;
    if (!createdSubCombos.has(subKey)) {
      await storage.createPetitionCategory({
        level: "sub",
        code: sub,
        name: sub,
        parentCode: main,
        sortOrder: String(sortOrder++),
      });
      createdSubCombos.add(subKey);

      for (const detail of details) {
        await storage.createPetitionCategory({
          level: "detail",
          code: detail,
          name: detail,
          parentCode: sub,
          sortOrder: String(sortOrder++),
        });
      }
    }
  }

  const totalCategories = await storage.getAllPetitionCategories();
  console.log(`[CategoryInitializer] AI-PMP VOC 분류 체계 초기화 완료: ${totalCategories.length}개 카테고리`);
}

export function classifyPetitionType(content: string): string {
  const lowerContent = content.toLowerCase();
  
  let maxScore = 0;
  let bestType = "기타";

  for (const [type, keywords] of Object.entries(PETITION_TYPE_KEYWORDS)) {
    if (keywords.length === 0) continue;
    
    let score = 0;
    for (const keyword of keywords) {
      if (lowerContent.includes(keyword)) {
        score++;
      }
    }
    
    if (score > maxScore) {
      maxScore = score;
      bestType = type;
    }
  }

  return bestType;
}

export function classifyMainCategory(content: string): string {
  const lowerContent = content.toLowerCase();
  
  let maxScore = 0;
  let bestCategory = "기타";

  for (const [category, keywords] of Object.entries(MAIN_CATEGORY_KEYWORDS)) {
    let score = 0;
    for (const keyword of keywords) {
      if (lowerContent.includes(keyword)) {
        score++;
      }
    }
    
    if (score > maxScore) {
      maxScore = score;
      bestCategory = category;
    }
  }

  return bestCategory;
}

export { PETITION_TYPE_KEYWORDS, MAIN_CATEGORY_KEYWORDS, CATEGORY_HIERARCHY };
