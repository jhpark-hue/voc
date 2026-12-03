import { createHmac } from "crypto";
import type { LicensePayload, LicenseValidationResult, LicenseType } from "@shared/schema";

// 공개된 이전 기본값은 개발 호환성에만 사용합니다.
const DEVELOPMENT_LICENSE_SECRET = "AI_RAR_DEFAULT_LICENSE_SECRET_CHANGE_IN_PRODUCTION_2025";
const LICENSE_CONFIGURATION_ERROR =
  "라이선스 서명 설정 오류: 운영 환경에서는 안전한 LICENSE_SECRET 설정이 필요합니다.";

// 라이선스를 사용하지 않는 설치의 시작은 막지 않고, 서명 작업 시 실패합니다.
const getLicenseSecret = (): string => {
  const secret = process.env.LICENSE_SECRET;

  if (process.env.NODE_ENV !== "development" && process.env.NODE_ENV !== "test") {
    if (!secret || secret.trim().length < 32 ||
        secret.trim() === DEVELOPMENT_LICENSE_SECRET ||
        /^(replace[_-]with|change[_-]?me|your[_-])/i.test(secret.trim())) {
      throw new Error(LICENSE_CONFIGURATION_ERROR);
    }
    return secret;
  }

  if (!secret?.trim()) {
    console.warn("LICENSE_SECRET 미설정: 개발·테스트 전용 기본값을 사용합니다.");
    return DEVELOPMENT_LICENSE_SECRET;
  }
  return secret;
};

// 라이선스 키 생성
export function generateLicenseKey(payload: LicensePayload): string {
  const secret = getLicenseSecret();
  // 페이로드를 JSON으로 직렬화
  const payloadJson = JSON.stringify(payload);
  const payloadBase64 = Buffer.from(payloadJson).toString("base64url");
  
  // HMAC-SHA256으로 서명 생성
  const signature = createHmac("sha256", secret)
    .update(payloadJson)
    .digest("base64url");
  
  // 형식: payload.signature
  return `${payloadBase64}.${signature}`;
}

// 라이선스 키 검증
export function validateLicenseKey(licenseKey: string): LicenseValidationResult {
  try {
    const secret = getLicenseSecret();
    // 라이선스 키를 페이로드와 서명으로 분리
    const parts = licenseKey.split(".");
    if (parts.length !== 2) {
      return { valid: false, error: "유효하지 않은 라이선스 키 형식입니다." };
    }
    
    const [payloadBase64, signature] = parts;
    
    // 페이로드 디코딩
    const payloadJson = Buffer.from(payloadBase64, "base64url").toString("utf-8");
    const payload: LicensePayload = JSON.parse(payloadJson);
    
    // 서명 검증
    const expectedSignature = createHmac("sha256", secret)
      .update(payloadJson)
      .digest("base64url");
    
    if (signature !== expectedSignature) {
      return { valid: false, error: "라이선스 키가 위조되었거나 손상되었습니다." };
    }
    
    // 만료일 검증
    const now = new Date();
    const expiresAt = new Date(payload.expiresAt);
    
    if (now > expiresAt) {
      return { 
        valid: false, 
        error: "라이선스가 만료되었습니다.",
        license: payload,
        daysRemaining: 0,
      };
    }
    
    // 남은 기간 계산
    const daysRemaining = Math.ceil((expiresAt.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    
    return {
      valid: true,
      license: payload,
      daysRemaining,
    };
  } catch (error) {
    return { 
      valid: false, 
      error: error instanceof Error && error.message === LICENSE_CONFIGURATION_ERROR
        ? LICENSE_CONFIGURATION_ERROR
        : "라이선스 키 검증 중 오류가 발생했습니다."
    };
  }
}

// 평가판 라이선스 생성 (15일)
export function generateTrialLicense(organizationName: string): string {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000); // 15일 후
  
  const payload: LicensePayload = {
    organizationName,
    licenseType: "trial",
    issuedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    features: ["basic"],
  };
  
  return generateLicenseKey(payload);
}

// 엔터프라이즈 라이선스 생성 (GPU 지원)
export function generateEnterpriseLicense(
  organizationName: string,
  durationDays: number,
  maxUsers?: number,
): string {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);
  
  const payload: LicensePayload = {
    organizationName,
    licenseType: "enterprise",
    issuedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    maxUsers,
    features: ["gpu", "advanced_analytics", "knowledge_graph", "custom_models", "api_access"],
  };
  
  return generateLicenseKey(payload);
}

// 라이트 라이선스 생성 (CPU 전용)
export function generateLiteLicense(
  organizationName: string,
  durationDays: number,
  maxUsers?: number,
): string {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);
  
  const payload: LicensePayload = {
    organizationName,
    licenseType: "lite",
    issuedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    maxUsers,
    features: ["basic", "standard_analytics"],
  };
  
  return generateLicenseKey(payload);
}

// 라이선스 타입별 기능 확인
export function hasFeature(licenseType: LicenseType, feature: string): boolean {
  const features: Record<LicenseType, string[]> = {
    trial: ["basic"],
    enterprise: ["gpu", "advanced_analytics", "knowledge_graph", "custom_models", "api_access"],
    lite: ["basic", "standard_analytics"],
  };
  
  return features[licenseType]?.includes(feature) || false;
}

// 라이선스 정보 표시용 포맷팅
export function formatLicenseInfo(payload: LicensePayload): string {
  const typeNames: Record<LicenseType, string> = {
    trial: "평가판",
    enterprise: "엔터프라이즈 (GPU)",
    lite: "라이트 (CPU)",
  };
  
  const issuedAt = new Date(payload.issuedAt);
  const expiresAt = new Date(payload.expiresAt);
  const now = new Date();
  const daysRemaining = Math.ceil((expiresAt.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  
  return `
=== 라이선스 정보 ===
기관명: ${payload.organizationName}
라이선스 타입: ${typeNames[payload.licenseType]}
발급일: ${issuedAt.toLocaleDateString("ko-KR")}
만료일: ${expiresAt.toLocaleDateString("ko-KR")}
남은 기간: ${daysRemaining > 0 ? `${daysRemaining}일` : "만료됨"}
${payload.maxUsers ? `최대 사용자: ${payload.maxUsers}명` : ""}
활성 기능: ${payload.features?.join(", ") || "기본"}
`.trim();
}
