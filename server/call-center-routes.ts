import express from "express";
import { storage } from "./storage";
import { insertCallCenterIntegrationSchema, insertCallRecordSchema } from "@shared/schema";

const router = express.Router();

// ==================== 콜센터 연동 설정 관련 라우트 ====================

// 모든 콜센터 연동 조회
router.get("/integrations", async (req, res) => {
  try {
    const integrations = await storage.getAllCallCenterIntegrations();
    res.json(integrations);
  } catch (error) {
    console.error("Failed to get call center integrations:", error);
    res.status(500).json({ error: "Failed to get call center integrations" });
  }
});

// 활성화된 콜센터 연동만 조회
router.get("/integrations/active", async (req, res) => {
  try {
    const integrations = await storage.getActiveCallCenterIntegrations();
    res.json(integrations);
  } catch (error) {
    console.error("Failed to get active call center integrations:", error);
    res.status(500).json({ error: "Failed to get active call center integrations" });
  }
});

// 특정 콜센터 연동 조회
router.get("/integrations/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const integration = await storage.getCallCenterIntegration(id);
    
    if (!integration) {
      return res.status(404).json({ error: "Integration not found" });
    }
    
    res.json(integration);
  } catch (error) {
    console.error("Failed to get call center integration:", error);
    res.status(500).json({ error: "Failed to get call center integration" });
  }
});

// 콜센터 연동 생성
router.post("/integrations", async (req, res) => {
  try {
    const validatedData = insertCallCenterIntegrationSchema.parse(req.body);
    const integration = await storage.createCallCenterIntegration(validatedData);
    res.status(201).json(integration);
  } catch (error: any) {
    console.error("Failed to create call center integration:", error);
    res.status(400).json({ error: error.message || "Failed to create call center integration" });
  }
});

// 콜센터 연동 업데이트
router.patch("/integrations/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const integration = await storage.updateCallCenterIntegration(id, req.body);
    
    if (!integration) {
      return res.status(404).json({ error: "Integration not found" });
    }
    
    res.json(integration);
  } catch (error: any) {
    console.error("Failed to update call center integration:", error);
    res.status(400).json({ error: error.message || "Failed to update call center integration" });
  }
});

// 콜센터 연동 삭제
router.delete("/integrations/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const deleted = await storage.deleteCallCenterIntegration(id);
    
    if (!deleted) {
      return res.status(404).json({ error: "Integration not found" });
    }
    
    res.json({ success: true });
  } catch (error) {
    console.error("Failed to delete call center integration:", error);
    res.status(500).json({ error: "Failed to delete call center integration" });
  }
});

// 콜센터 데이터 동기화 (수동 트리거)
router.post("/integrations/:id/sync", async (req, res) => {
  try {
    const { id } = req.params;
    const integration = await storage.getCallCenterIntegration(id);
    
    if (!integration) {
      return res.status(404).json({ error: "Integration not found" });
    }
    
    if (integration.isActive !== "true") {
      return res.status(400).json({ error: "Integration is not active" });
    }
    
    // TODO: 실제 콜센터 API 호출 및 데이터 동기화 로직 구현
    // 현재는 동기화 시작만 기록
    await storage.updateCallCenterIntegration(id, {
      lastSyncAt: new Date(),
      lastSyncStatus: "success"
    });
    
    res.json({ message: "Sync initiated successfully" });
  } catch (error) {
    console.error("Failed to sync call center data:", error);
    res.status(500).json({ error: "Failed to sync call center data" });
  }
});

// ==================== 콜센터 통화 기록 관련 라우트 ====================

// 모든 통화 기록 조회
router.get("/call-records", async (req, res) => {
  try {
    const { integrationId, unconvertedOnly } = req.query;
    
    let records;
    if (integrationId && typeof integrationId === "string") {
      records = await storage.getCallRecordsByIntegration(integrationId);
    } else if (unconvertedOnly === "true") {
      records = await storage.getUnconvertedCallRecords();
    } else {
      records = await storage.getAllCallRecords();
    }
    
    res.json(records);
  } catch (error) {
    console.error("Failed to get call records:", error);
    res.status(500).json({ error: "Failed to get call records" });
  }
});

// 특정 통화 기록 조회
router.get("/call-records/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const record = await storage.getCallRecord(id);
    
    if (!record) {
      return res.status(404).json({ error: "Call record not found" });
    }
    
    res.json(record);
  } catch (error) {
    console.error("Failed to get call record:", error);
    res.status(500).json({ error: "Failed to get call record" });
  }
});

// 통화 기록 생성
router.post("/call-records", async (req, res) => {
  try {
    const validatedData = insertCallRecordSchema.parse(req.body);
    const record = await storage.createCallRecord(validatedData);
    res.status(201).json(record);
  } catch (error: any) {
    console.error("Failed to create call record:", error);
    res.status(400).json({ error: error.message || "Failed to create call record" });
  }
});

// 통화 기록 업데이트
router.patch("/call-records/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const record = await storage.updateCallRecord(id, req.body);
    
    if (!record) {
      return res.status(404).json({ error: "Call record not found" });
    }
    
    res.json(record);
  } catch (error: any) {
    console.error("Failed to update call record:", error);
    res.status(400).json({ error: error.message || "Failed to update call record" });
  }
});

// 통화 기록을 민원으로 전환
router.post("/call-records/:id/convert-to-petition", async (req, res) => {
  try {
    const { id } = req.params;
    const callRecord = await storage.getCallRecord(id);
    
    if (!callRecord) {
      return res.status(404).json({ error: "Call record not found" });
    }
    
    if (callRecord.convertedToPetition === "true") {
      return res.status(400).json({ error: "Call record already converted to petition" });
    }
    
    // 민원 생성
    const petition = await storage.createPetition({
      name: callRecord.customerName,
      contact: callRecord.customerPhone,
      title: callRecord.summary?.substring(0, 50) || `콜센터 통화 기록 - ${callRecord.customerName}`,
      content: callRecord.transcript || callRecord.summary || "통화 기록에서 변환된 민원입니다.",
      category: callRecord.category || "일반문의",
      department: "영업기획처", // 기본 부서
      receptionType: "콜센터",
      status: "접수",
    });
    
    // 통화 기록을 민원으로 전환 표시
    const updatedRecord = await storage.convertCallRecordToPetition(id, petition.id);
    
    res.json({
      success: true,
      petition,
      callRecord: updatedRecord
    });
  } catch (error) {
    console.error("Failed to convert call record to petition:", error);
    res.status(500).json({ error: "Failed to convert call record to petition" });
  }
});

export default router;
