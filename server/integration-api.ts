import type { Express, Request, Response } from "express";
import { storage } from "./storage";
import { insertIntegrationSettingSchema } from "@shared/schema";
import { z } from "zod";

type ExternalRecord = Record<string, unknown>;

function isExternalRecord(value: unknown): value is ExternalRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(record: ExternalRecord, field: string, fallback?: string): string | undefined {
  const value = record[field];
  return typeof value === "string" ? value : fallback;
}

export function setupIntegrationAPI(app: Express) {
  // Get all integration settings
  app.get("/api/admin/integration-settings", async (req: Request, res: Response) => {
    try {
      const settings = await storage.getAllIntegrationSettings();
      res.json(settings);
    } catch (error) {
      console.error("Failed to get integration settings:", error);
      res.status(500).json({ message: "연계 설정 조회에 실패했습니다." });
    }
  });

  // Get active integration settings
  app.get("/api/admin/integration-settings/active", async (req: Request, res: Response) => {
    try {
      const settings = await storage.getActiveIntegrationSettings();
      res.json(settings);
    } catch (error) {
      console.error("Failed to get active integration settings:", error);
      res.status(500).json({ message: "활성 연계 설정 조회에 실패했습니다." });
    }
  });

  // Create integration setting
  app.post("/api/admin/integration-settings", async (req: Request, res: Response) => {
    try {
      const validated = insertIntegrationSettingSchema.parse(req.body);
      const setting = await storage.createIntegrationSetting(validated);
      res.status(201).json(setting);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "입력 데이터가 올바르지 않습니다.", errors: error.errors });
      }
      console.error("Failed to create integration setting:", error);
      res.status(500).json({ message: "연계 설정 생성에 실패했습니다." });
    }
  });

  // Update integration setting
  app.patch("/api/admin/integration-settings/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const updates = req.body;
      
      const setting = await storage.updateIntegrationSetting(id, updates);
      if (!setting) {
        return res.status(404).json({ message: "연계 설정을 찾을 수 없습니다." });
      }
      
      res.json(setting);
    } catch (error) {
      console.error("Failed to update integration setting:", error);
      res.status(500).json({ message: "연계 설정 업데이트에 실패했습니다." });
    }
  });

  // Delete integration setting
  app.delete("/api/admin/integration-settings/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const deleted = await storage.deleteIntegrationSetting(id);
      
      if (!deleted) {
        return res.status(404).json({ message: "연계 설정을 찾을 수 없습니다." });
      }
      
      res.json({ message: "연계 설정이 삭제되었습니다." });
    } catch (error) {
      console.error("Failed to delete integration setting:", error);
      res.status(500).json({ message: "연계 설정 삭제에 실패했습니다." });
    }
  });

  // Test API connection
  app.post("/api/admin/integration-settings/:id/test", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const setting = await storage.getIntegrationSetting(id);
      
      if (!setting) {
        return res.status(404).json({ message: "연계 설정을 찾을 수 없습니다." });
      }

      if (setting.type === "api" && setting.apiConfig) {
        const config = setting.apiConfig;
        const headers: Record<string, string> = { ...config.headers };
        
        if (config.authType === "bearer" && config.authCredentials?.token) {
          headers["Authorization"] = `Bearer ${config.authCredentials.token}`;
        } else if (config.authType === "apiKey" && config.authCredentials?.apiKey && config.authCredentials?.headerName) {
          headers[config.authCredentials.headerName] = config.authCredentials.apiKey;
        }

        const response = await fetch(config.url, {
          method: config.method || "GET",
          headers,
          body: config.requestBody ? JSON.stringify(config.requestBody) : undefined,
        });

        const data = await response.json();
        
        res.json({
          success: response.ok,
          status: response.status,
          statusText: response.statusText,
          data: data,
        });
      } else if (setting.type === "database" && setting.dbConfig) {
        res.json({
          success: false,
          message: "데이터베이스 연결 테스트는 아직 지원되지 않습니다.",
        });
      } else {
        res.status(400).json({ message: "올바른 연계 설정이 아닙니다." });
      }
    } catch (error) {
      console.error("Failed to test integration:", error);
      res.status(500).json({
        success: false,
        message: error instanceof Error ? error.message : "연계 테스트에 실패했습니다.",
      });
    }
  });

  // Sync data from integration
  app.post("/api/admin/integration-settings/:id/sync", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const setting = await storage.getIntegrationSetting(id);
      
      if (!setting) {
        return res.status(404).json({ message: "연계 설정을 찾을 수 없습니다." });
      }

      let syncResult = {
        totalRecords: 0,
        successRecords: 0,
        failedRecords: 0,
        errorMessages: [] as string[],
      };

      if (setting.type === "api" && setting.apiConfig) {
        const config = setting.apiConfig;
        const headers: Record<string, string> = { ...config.headers };
        
        if (config.authType === "bearer" && config.authCredentials?.token) {
          headers["Authorization"] = `Bearer ${config.authCredentials.token}`;
        } else if (config.authType === "apiKey" && config.authCredentials?.apiKey && config.authCredentials?.headerName) {
          headers[config.authCredentials.headerName] = config.authCredentials.apiKey;
        }

        const response = await fetch(config.url, {
          method: config.method || "GET",
          headers,
          body: config.requestBody ? JSON.stringify(config.requestBody) : undefined,
        });

        if (!response.ok) {
          throw new Error(`API 요청 실패: ${response.statusText}`);
        }

        const data: unknown = await response.json();
        const records = (Array.isArray(data) ? data : [data]).filter(isExternalRecord);
        
        syncResult.totalRecords = records.length;
        
        for (const record of records) {
          try {
            const mappedData: ExternalRecord = {};
            
            if (config.responseMapping) {
              for (const [targetField, sourceField] of Object.entries(config.responseMapping)) {
                mappedData[targetField] = record[sourceField];
              }
            } else {
              Object.assign(mappedData, record);
            }
            
            await storage.createPetition({
              name: stringValue(mappedData, "name", "외부 시스템")!,
              contact: stringValue(mappedData, "contact", "000-0000-0000")!,
              title: stringValue(mappedData, "title", "외부 연계 민원"),
              content: stringValue(mappedData, "content", "")!,
              category: stringValue(mappedData, "category", "일반민원")!,
              department: stringValue(mappedData, "department"),
              status: stringValue(mappedData, "status", "접수"),
              receptionType: "웹",
            });
            
            syncResult.successRecords++;
          } catch (error) {
            syncResult.failedRecords++;
            syncResult.errorMessages.push(error instanceof Error ? error.message : "알 수 없는 오류");
          }
        }
      }

      await storage.updateIntegrationSetting(id, {
        lastSyncAt: new Date(),
        lastSyncStatus: syncResult.failedRecords === 0 ? "success" : "failed",
        lastSyncResult: syncResult,
      });

      res.json({
        message: "동기화가 완료되었습니다.",
        result: syncResult,
      });
    } catch (error) {
      console.error("Failed to sync integration:", error);
      
      await storage.updateIntegrationSetting(req.params.id, {
        lastSyncAt: new Date(),
        lastSyncStatus: "failed",
        lastSyncResult: {
          totalRecords: 0,
          successRecords: 0,
          failedRecords: 0,
          errorMessages: [error instanceof Error ? error.message : "알 수 없는 오류"],
        },
      });
      
      res.status(500).json({
        message: error instanceof Error ? error.message : "동기화에 실패했습니다.",
      });
    }
  });
}
