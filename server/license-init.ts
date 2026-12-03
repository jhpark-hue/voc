import { storage } from "./storage";
import { validateLicenseKey } from "./license-utils";

export async function initializeLicenseFromEnv(): Promise<void> {
  const licenseKey = process.env.SYSTEM_LICENSE_KEY;
  
  if (!licenseKey) {
    console.log('[license-init] SYSTEM_LICENSE_KEY 환경 변수가 설정되지 않았습니다.');
    console.log('[license-init] 별도 라이선스 등록 없이 실행합니다.');
    return;
  }

  try {
    console.log('[license-init] 환경 변수에서 라이선스 자동 등록 시작...');
    
    const validation = validateLicenseKey(licenseKey);
    
    if (!validation.valid || !validation.license) {
      console.error('[license-init] ❌ 유효하지 않은 라이선스 키입니다:', validation.error);
      console.error('[license-init] SYSTEM_LICENSE_KEY 환경 변수를 확인해주세요.');
      return;
    }

    const existingLicense = await storage.getLicenseByKey(licenseKey);
    
    if (existingLicense) {
      if (existingLicense.isActive === "true") {
        console.log('[license-init] ✓ 라이선스가 이미 등록되어 있으며 활성 상태입니다.');
        console.log(`[license-init]   조직: ${existingLicense.organizationName}`);
        console.log(`[license-init]   타입: ${existingLicense.licenseType}`);
        console.log(`[license-init]   만료: ${existingLicense.expiresAt.toLocaleDateString('ko-KR')}`);
      } else {
        console.log('[license-init] 라이선스가 비활성 상태입니다. 활성화합니다...');
        await storage.updateLicense(existingLicense.id, { isActive: "true" });
        console.log('[license-init] ✓ 라이선스가 활성화되었습니다.');
      }
      return;
    }

    const allLicenses = await storage.getAllLicenses();
    const activeLicenses = allLicenses.filter(l => l.isActive === "true");
    
    if (activeLicenses.length > 0) {
      console.log(`[license-init] 기존 활성 라이선스 ${activeLicenses.length}개를 비활성화합니다...`);
      for (const license of activeLicenses) {
        await storage.updateLicense(license.id, { isActive: "false" });
        console.log(`[license-init]   - ${license.organizationName} (${license.licenseType}) 비활성화됨`);
      }
    }

    const newLicense = await storage.createLicense({
      organizationName: validation.license.organizationName,
      licenseKey,
      licenseType: validation.license.licenseType,
      expiresAt: new Date(validation.license.expiresAt),
      issuedAt: new Date(validation.license.issuedAt),
      maxUsers: validation.license.maxUsers?.toString(),
      features: validation.license.features,
      metadata: null,
      isActive: "true",
    });
    
    console.log('[license-init] ✓ 라이선스가 성공적으로 등록되었습니다!');
    console.log(`[license-init]   조직: ${newLicense.organizationName}`);
    console.log(`[license-init]   타입: ${newLicense.licenseType}`);
    console.log(`[license-init]   만료: ${newLicense.expiresAt.toLocaleDateString('ko-KR')}`);
    console.log(`[license-init]   남은 기간: ${validation.daysRemaining}일`);
    
  } catch (error) {
    console.error('[license-init] ❌ 라이선스 자동 등록 실패:', error);
    console.error('[license-init] 관리자 화면에서 수동으로 라이선스를 등록해주세요.');
  }
}
