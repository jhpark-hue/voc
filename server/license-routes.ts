import type { Express } from "express";
import { z } from "zod";
import { storage } from "./storage";
import { validateLicenseKey, formatLicenseInfo } from "./license-utils";
import { insertLicenseSchema, type User } from "@shared/schema";

export function registerLicenseRoutes(app: Express) {
  // 활성 라이선스 조회
  app.get("/api/license/active", async (req, res) => {
    try {
      const license = await storage.getActiveLicense();
      if (!license) {
        return res.status(404).json({ error: "활성화된 라이선스가 없습니다." });
      }
      
      // 라이선스 검증
      const validation = validateLicenseKey(license.licenseKey);
      
      res.json({
        license,
        validation,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 모든 라이선스 조회
  app.get("/api/licenses", async (req, res) => {
    try {
      const user = req.user as User | undefined;
      if (!req.isAuthenticated() || user?.role !== "admin") {
        return res.status(403).json({ error: "관리자 권한이 필요합니다." });
      }
      
      const licenses = await storage.getAllLicenses();
      res.json(licenses);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 특정 라이선스 조회
  app.get("/api/licenses/:id", async (req, res) => {
    try {
      const user = req.user as User | undefined;
      if (!req.isAuthenticated() || user?.role !== "admin") {
        return res.status(403).json({ error: "관리자 권한이 필요합니다." });
      }
      
      const license = await storage.getLicense(req.params.id);
      if (!license) {
        return res.status(404).json({ error: "라이선스를 찾을 수 없습니다." });
      }
      
      res.json(license);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 라이선스 등록 (키로 등록)
  app.post("/api/license/activate", async (req, res) => {
    try {
      const user = req.user as User | undefined;
      if (!req.isAuthenticated() || user?.role !== "admin") {
        return res.status(403).json({ error: "관리자 권한이 필요합니다." });
      }
      
      const { licenseKey } = req.body;
      if (!licenseKey) {
        return res.status(400).json({ error: "라이선스 키가 필요합니다." });
      }
      
      // 라이선스 키 검증
      const validation = validateLicenseKey(licenseKey);
      if (!validation.valid || !validation.license) {
        return res.status(400).json({ 
          error: validation.error || "유효하지 않은 라이선스 키입니다." 
        });
      }
      
      // 이미 등록된 키인지 확인
      const existing = await storage.getLicenseByKey(licenseKey);
      if (existing) {
        return res.status(400).json({ error: "이미 등록된 라이선스 키입니다." });
      }
      
      // 라이선스 생성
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
      
      res.json({
        message: "라이선스가 성공적으로 등록되었습니다.",
        license: newLicense,
        validation,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 라이선스 키 검증 (등록하지 않고 검증만)
  app.post("/api/license/validate", async (req, res) => {
    try {
      const { licenseKey } = req.body;
      if (!licenseKey) {
        return res.status(400).json({ error: "라이선스 키가 필요합니다." });
      }
      
      const validation = validateLicenseKey(licenseKey);
      
      if (validation.valid && validation.license) {
        const formattedInfo = formatLicenseInfo(validation.license);
        res.json({
          ...validation,
          formattedInfo,
        });
      } else {
        res.json(validation);
      }
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 라이선스 업데이트 (활성화/비활성화)
  app.patch("/api/licenses/:id", async (req, res) => {
    try {
      const user = req.user as User | undefined;
      if (!req.isAuthenticated() || user?.role !== "admin") {
        return res.status(403).json({ error: "관리자 권한이 필요합니다." });
      }
      
      const { isActive } = req.body;
      const updated = await storage.updateLicense(req.params.id, { isActive });
      
      if (!updated) {
        return res.status(404).json({ error: "라이선스를 찾을 수 없습니다." });
      }
      
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 라이선스 삭제
  app.delete("/api/licenses/:id", async (req, res) => {
    try {
      const user = req.user as User | undefined;
      if (!req.isAuthenticated() || user?.role !== "admin") {
        return res.status(403).json({ error: "관리자 권한이 필요합니다." });
      }
      
      const deleted = await storage.deleteLicense(req.params.id);
      if (!deleted) {
        return res.status(404).json({ error: "라이선스를 찾을 수 없습니다." });
      }
      
      res.json({ message: "라이선스가 삭제되었습니다." });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });
}
