import type { Express, Request, Response } from "express";
import { storage } from "./storage";

interface OutlierResult {
  id: string;
  petitionContent: string;
  department: string;
  aiGeneratedResponse: string;
  outlierScore: number;
  outlierReasons: string[];
}

export function setupOutlierDetectionAPI(app: Express) {
  // Detect outliers in training data
  app.post("/api/admin/detect-outliers", async (req: Request, res: Response) => {
    try {
      const feedbacks = await storage.getAllFeedbacks();
      const outliers: OutlierResult[] = [];
      
      const departmentContentLengths: Record<string, number[]> = {};
      const departmentResponseLengths: Record<string, number[]> = {};
      
      for (const feedback of feedbacks) {
        if (!departmentContentLengths[feedback.department]) {
          departmentContentLengths[feedback.department] = [];
          departmentResponseLengths[feedback.department] = [];
        }
        departmentContentLengths[feedback.department].push(feedback.petitionContent.length);
        departmentResponseLengths[feedback.department].push(feedback.aiGeneratedResponse.length);
      }
      
      const calculateStats = (values: number[]) => {
        const mean = values.reduce((a, b) => a + b, 0) / values.length;
        const variance = values.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / values.length;
        const stdDev = Math.sqrt(variance);
        return { mean, stdDev };
      };
      
      for (const feedback of feedbacks) {
        const outlierReasons: string[] = [];
        let outlierScore = 0;
        
        const contentStats = calculateStats(departmentContentLengths[feedback.department] || []);
        const responseStats = calculateStats(departmentResponseLengths[feedback.department] || []);
        
        const contentZScore = Math.abs((feedback.petitionContent.length - contentStats.mean) / (contentStats.stdDev || 1));
        const responseZScore = Math.abs((feedback.aiGeneratedResponse.length - responseStats.mean) / (responseStats.stdDev || 1));
        
        if (contentZScore > 3) {
          outlierReasons.push("민원 내용 길이가 비정상적입니다");
          outlierScore += contentZScore;
        }
        
        if (responseZScore > 3) {
          outlierReasons.push("AI 응답 길이가 비정상적입니다");
          outlierScore += responseZScore;
        }
        
        if (feedback.petitionContent.length < 10) {
          outlierReasons.push("민원 내용이 너무 짧습니다");
          outlierScore += 2;
        }
        
        if (feedback.aiGeneratedResponse.length < 20) {
          outlierReasons.push("AI 응답이 너무 짧습니다");
          outlierScore += 2;
        }
        
        const specialCharRatio = (feedback.petitionContent.match(/[^가-힣a-zA-Z0-9\s]/g) || []).length / feedback.petitionContent.length;
        if (specialCharRatio > 0.3) {
          outlierReasons.push("특수 문자 비율이 높습니다");
          outlierScore += 3;
        }
        
        const repeatedChars = feedback.petitionContent.match(/(.)\1{5,}/g);
        if (repeatedChars && repeatedChars.length > 0) {
          outlierReasons.push("반복되는 문자가 많습니다");
          outlierScore += 3;
        }
        
        if (outlierReasons.length > 0) {
          outliers.push({
            id: feedback.id,
            petitionContent: feedback.petitionContent,
            department: feedback.department,
            aiGeneratedResponse: feedback.aiGeneratedResponse,
            outlierScore,
            outlierReasons,
          });
          
          await storage.updateFeedbackOutlier(
            feedback.id, 
            "true", 
            outlierReasons.join("; ")
          );
        }
      }
      
      outliers.sort((a, b) => b.outlierScore - a.outlierScore);
      
      res.json({
        totalFeedbacks: feedbacks.length,
        outliersDetected: outliers.length,
        outliers: outliers.slice(0, 50),
      });
    } catch (error) {
      console.error("Failed to detect outliers:", error);
      res.status(500).json({ message: "이상치 탐지에 실패했습니다." });
    }
  });

  // Mark feedback as outlier
  app.post("/api/admin/feedback/:id/mark-outlier", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { reason } = req.body;
      
      const feedback = await storage.getAllFeedbacks();
      const target = feedback.find(f => f.id === id);
      
      if (!target) {
        return res.status(404).json({ message: "피드백을 찾을 수 없습니다." });
      }
      
      await storage.updateFeedbackOutlier(id, "true", reason || "관리자가 수동으로 이상치로 표시함");
      
      res.json({ message: "이상치로 표시되었습니다." });
    } catch (error) {
      console.error("Failed to mark as outlier:", error);
      res.status(500).json({ message: "이상치 표시에 실패했습니다." });
    }
  });

  // Remove outlier feedbacks
  app.post("/api/admin/remove-outliers", async (req: Request, res: Response) => {
    try {
      const { feedbackIds } = req.body;
      
      if (!Array.isArray(feedbackIds)) {
        return res.status(400).json({ message: "피드백 ID 목록이 올바르지 않습니다." });
      }
      
      let removedCount = 0;
      for (const id of feedbackIds) {
        const updated = await storage.updateFeedbackOutlier(id, "true", "일괄 제거됨");
        if (updated) removedCount++;
      }
      
      res.json({
        message: `${removedCount}개의 이상치가 제거되었습니다.`,
        removedCount,
      });
    } catch (error) {
      console.error("Failed to remove outliers:", error);
      res.status(500).json({ message: "이상치 제거에 실패했습니다." });
    }
  });

  // Get training data quality stats
  app.get("/api/admin/training-data-quality", async (req: Request, res: Response) => {
    try {
      const feedbacks = await storage.getAllFeedbacks();
      
      const totalFeedbacks = feedbacks.length;
      const approvedFeedbacks = feedbacks.filter(f => f.usedForTraining === "approved").length;
      const rejectedFeedbacks = feedbacks.filter(f => f.usedForTraining === "rejected").length;
      const pendingFeedbacks = feedbacks.filter(f => f.usedForTraining === "pending").length;
      
      const avgContentLength = feedbacks.reduce((sum, f) => sum + f.petitionContent.length, 0) / totalFeedbacks || 0;
      const avgResponseLength = feedbacks.reduce((sum, f) => sum + f.aiGeneratedResponse.length, 0) / totalFeedbacks || 0;
      
      const departmentDistribution: Record<string, number> = {};
      feedbacks.forEach(f => {
        departmentDistribution[f.department] = (departmentDistribution[f.department] || 0) + 1;
      });
      
      res.json({
        totalFeedbacks,
        approvedFeedbacks,
        rejectedFeedbacks,
        pendingFeedbacks,
        avgContentLength: Math.round(avgContentLength),
        avgResponseLength: Math.round(avgResponseLength),
        departmentDistribution,
      });
    } catch (error) {
      console.error("Failed to get training data quality:", error);
      res.status(500).json({ message: "학습 데이터 품질 정보 조회에 실패했습니다." });
    }
  });
}

export function setupSatisfactionAPI(app: Express) {
  // Get satisfaction feedback for a response
  app.get("/api/responses/:id/satisfaction", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      
      const feedback = await storage.getFeedbackByResponseId(id);
      
      if (!feedback) {
        return res.status(404).json({ message: "평가를 찾을 수 없습니다." });
      }
      
      res.json(feedback);
    } catch (error) {
      console.error("Failed to get satisfaction:", error);
      res.status(500).json({ message: "만족도 평가 조회에 실패했습니다." });
    }
  });

  // Submit satisfaction rating
  app.post("/api/responses/:id/satisfaction", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { satisfactionScore, satisfactionComments } = req.body;
      
      // Check if feedback already exists
      const existingFeedback = await storage.getFeedbackByResponseId(id);
      if (existingFeedback) {
        return res.status(400).json({ message: "이미 평가가 제출되었습니다." });
      }
      
      const response = await storage.getResponse(id);
      if (!response) {
        return res.status(404).json({ message: "응답을 찾을 수 없습니다." });
      }
      
      const petition = await storage.getPetition(response.petitionId);
      if (!petition) {
        return res.status(404).json({ message: "민원을 찾을 수 없습니다." });
      }
      
      const feedback = await storage.saveResponseFeedback({
        responseId: id,
        petitionId: response.petitionId,
        petitionContent: petition.content,
        department: petition.department,
        category: petition.category,
        aiGeneratedResponse: response.content,
        humanEditedResponse: null,
        feedbackType: parseInt(satisfactionScore) >= 4 ? "positive" : "negative",
        rating: satisfactionScore?.toString(),
        comments: satisfactionComments,
        satisfactionScore: satisfactionScore?.toString(),
        satisfactionComments,
        usedForTraining: "pending",
      });
      
      res.json({
        message: "만족도 평가가 제출되었습니다.",
        feedback,
      });
    } catch (error) {
      console.error("Failed to submit satisfaction:", error);
      res.status(500).json({ message: "만족도 평가 제출에 실패했습니다." });
    }
  });

  // Get satisfaction stats
  app.get("/api/admin/satisfaction-stats", async (req: Request, res: Response) => {
    try {
      const feedbacks = await storage.getAllFeedbacks();
      const withSatisfaction = feedbacks.filter(f => f.satisfactionScore);
      
      const totalRatings = withSatisfaction.length;
      const avgSatisfaction = withSatisfaction.reduce((sum, f) => sum + parseInt(f.satisfactionScore || "0"), 0) / totalRatings || 0;
      
      const ratingDistribution: Record<string, number> = {
        "1": 0,
        "2": 0,
        "3": 0,
        "4": 0,
        "5": 0,
      };
      
      withSatisfaction.forEach(f => {
        const score = f.satisfactionScore || "0";
        if (ratingDistribution[score] !== undefined) {
          ratingDistribution[score]++;
        }
      });
      
      res.json({
        totalRatings,
        avgSatisfaction: Math.round(avgSatisfaction * 10) / 10,
        ratingDistribution,
        satisfactionRate: ((ratingDistribution["4"] + ratingDistribution["5"]) / totalRatings * 100) || 0,
      });
    } catch (error) {
      console.error("Failed to get satisfaction stats:", error);
      res.status(500).json({ message: "만족도 통계 조회에 실패했습니다." });
    }
  });
}
