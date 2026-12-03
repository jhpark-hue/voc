import type { Express, RequestHandler } from "express";
import type { User, Petition } from "@shared/schema";
import { z } from "zod";
import type { IStorage } from "./storage";
import type { generatePetitionResponse as Generate } from "./gemini";
import type { milvusVectorStore as Vector } from "./milvus-vector-store";
import { requireRole } from "./middleware";

export function registerPetitionResponseRoutes(app: Express, dependencies: {
  storage: Pick<IStorage, "getPetition" | "getResponseByPetitionId" | "updateResponse" | "createResponse" | "getAllResponseTemplates">;
  generatePetitionResponse: typeof Generate;
  milvusVectorStore: Pick<typeof Vector, "searchSimilar">;
}) {
  const { storage, generatePetitionResponse, milvusVectorStore } = dependencies;
  const generating = new Set<string>();
  const claim: RequestHandler = (req, res, next) => {
    if (generating.has(req.params.id)) return void res.status(409).json({ message: '이미 답변을 생성 중입니다.' });
    generating.add(req.params.id); next();
  };
  const optionsSchema = z.object({ tone: z.enum(['formal', 'friendly', 'professional', 'empathetic']).default('formal'),
    length: z.enum(['short', 'medium', 'long']).default('medium') });
  const prepare: RequestHandler = async (req, res, next) => {
    try {
      const options = optionsSchema.safeParse(req.body ?? {});
      if (!options.success) return void res.status(400).json({ message: '답변 어조 또는 길이 설정이 올바르지 않습니다.' });
      const petition = await storage.getPetition(req.params.id);
      if (!petition) return void res.status(404).json({ message: '문의를 찾을 수 없습니다.' });
      const user = req.user as User;
      if (user.role !== 'admin' && (!user.department || (petition.department !== user.department && !petition.collaborativeDepartments?.includes(user.department)))) {
        return void res.status(403).json({ message: '해당 민원의 답변을 생성할 권한이 없습니다.' });
      }
      req.body = options.data;
      res.locals.petition = petition;
      next();
    } catch (error) { next(error); }
  };
  // Generate AI response for petition
  app.post("/api/petitions/:id/generate-response", requireRole('admin', 'department'), prepare, claim, async (req, res) => {
    try {
      const petition = res.locals.petition as Petition;
      if (!petition) {
        return res.status(404).json({ message: "문의를 찾을 수 없습니다." });
      }

      const { tone = "formal", length = "medium" } = req.body;
      
      // 로그인한 사용자의 부서 사용 (없으면 민원 배정 부서)
      const user = req.user as any;
      const userDepartment = user?.department || petition.department;
      
      console.log(`[generate-response] User department: ${userDepartment}, Petition department: ${petition.department}`);

      // Generate primary department response with user's department
      const { response, analysis, explanationData } = await generatePetitionResponse(
        petition.content,
        userDepartment,  // 로그인 사용자 부서 사용
        petition.category,
        tone,
        length,
        {
          categoryMain: petition.categoryMain || undefined,
          categorySub: petition.categorySub || undefined,
          categoryDetail: petition.categoryDetail || undefined
        }
      );

      // Generate collaborative department responses in parallel
      const collaborativeResponses: Array<{ department: string; content: string }> = [];
      const failedDepartments: string[] = [];
      if (petition.collaborativeDepartments && petition.collaborativeDepartments.length > 0) {
        const collabPromises = petition.collaborativeDepartments.map(async (dept) => {
          try {
            const { response: collabResponse } = await generatePetitionResponse(
              petition.content,
              dept,
              petition.category,
              tone,
              length
            );
            return {
              department: dept,
              content: collabResponse,
              success: true
            };
          } catch (error) {
            console.error(`Failed to generate response for collaborative department ${dept}:`, error);
            return {
              department: dept,
              content: "",
              success: false
            };
          }
        });

        const results = await Promise.all(collabPromises);
        results.forEach(result => {
          if (result.success) {
            collaborativeResponses.push({
              department: result.department,
              content: result.content,
            });
          } else {
            failedDepartments.push(result.department);
          }
        });
      }

      // Check if response already exists
      if (res.destroyed || req.aborted) return;
      let existingResponse = await storage.getResponseByPetitionId(petition.id);
      
      if (existingResponse) {
        // Update existing response
        existingResponse = await storage.updateResponse(existingResponse.id, {
          content: response,
          tone,
          length,
          aiAnalysis: analysis,
          explanationData,
          collaborativeResponses: collaborativeResponses.length > 0 ? collaborativeResponses : undefined,
        });
        res.json({
          ...existingResponse,
          warnings: failedDepartments.length > 0 
            ? [`다음 협조 부서의 답변 생성에 실패했습니다: ${failedDepartments.join(', ')}`]
            : undefined
        });
      } else {
        // Create new response
        const newResponse = await storage.createResponse({
          petitionId: petition.id,
          content: response,
          tone,
          length,
          aiAnalysis: analysis,
          explanationData,
          collaborativeResponses: collaborativeResponses.length > 0 ? collaborativeResponses : undefined,
        });
        res.json({
          ...newResponse,
          warnings: failedDepartments.length > 0 
            ? [`다음 협조 부서의 답변 생성에 실패했습니다: ${failedDepartments.join(', ')}`]
            : undefined
        });
      }
    } catch (error) {
      console.error("Response generation error:", error);
      res.status(500).json({ message: "답변 생성에 실패했습니다." });
    } finally {
      generating.delete(req.params.id);
    }
  });

  // Streaming AI response generation with real-time token visualization
  app.post("/api/petitions/:id/generate-response-stream", requireRole('admin', 'department'), prepare, claim, async (req, res) => {
    try {
      const petition = res.locals.petition as Petition;
      if (!petition) {
        return res.status(404).json({ message: "문의를 찾을 수 없습니다." });
      }

      const { tone = "formal", length = "medium" } = req.body;
      const user = req.user as any;
      const userDepartment = user?.department || petition.department;

      // Set up Server-Sent Events
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Cache-Control'
      });

      const sendEvent = (event: string, data: any) => {
        try {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        } catch (e) {
          console.error('[stream] Failed to send event:', e);
        }
      };

      // Phase 1: Analysis start
      sendEvent('phase', { phase: 'analysis', message: '민원 내용 분석 중...', progress: 0 });

      // Get similar petition context via vector search
      const similarResults = await milvusVectorStore.searchSimilar(petition.content, 3);
      
      sendEvent('phase', { phase: 'context', message: '유사 사례 검색 완료', progress: 20, similarCount: similarResults.length });

      // Phase 2: Template lookup - use VOC similar cases as primary source
      sendEvent('phase', { phase: 'template', message: '부서별 템플릿 조회 중...', progress: 30 });
      
      const allTemplates = await storage.getAllResponseTemplates();
      let departmentTemplates = allTemplates.filter(t => t.department === userDepartment).slice(0, 3);
      
      // If no department templates, use similar VOC cases instead
      const templateMessage = departmentTemplates.length > 0 
        ? `${departmentTemplates.length}개 템플릿 로드됨`
        : similarResults.length > 0 
          ? `VOC 유사사례 ${similarResults.length}건 활용`
          : '기본 템플릿 사용';
      
      sendEvent('phase', { phase: 'template_done', message: templateMessage, progress: 40 });

      // Phase 3: Response generation with token streaming simulation
      sendEvent('phase', { phase: 'generating', message: 'AI 응답 생성 시작...', progress: 50 });

      // Generate the full response first
      const { response, analysis, explanationData } = await generatePetitionResponse(
        petition.content,
        userDepartment,
        petition.category,
        tone,
        length,
        {
          categoryMain: petition.categoryMain || undefined,
          categorySub: petition.categorySub || undefined,
          categoryDetail: petition.categoryDetail || undefined
        }
      );

      // Stream the response token by token for visualization
      const tokens = Array.from(response);
      let accumulatedText = '';
      const totalTokens = tokens.length;
      
      for (let i = 0; i < totalTokens; i++) {
        if (res.destroyed || req.aborted) return;
        accumulatedText += tokens[i];
        
        // Send token event every few characters for smooth streaming
        if (i % 3 === 0 || i === totalTokens - 1) {
          const progress = 50 + Math.floor((i / totalTokens) * 45);
          sendEvent('token', { 
            token: tokens.slice(Math.max(0, i - 2), i + 1).join(''),
            accumulated: accumulatedText,
            tokenIndex: i + 1,
            totalTokens: totalTokens,
            progress: progress
          });
          
          // Small delay for visual effect
          await new Promise(resolve => setTimeout(resolve, 10));
        }
      }

      // Phase 4: Save response
      if (res.destroyed || req.aborted) return;
      sendEvent('phase', { phase: 'saving', message: '응답 저장 중...', progress: 95 });

      // Check if response already exists
      let existingResponse = await storage.getResponseByPetitionId(petition.id);
      let savedResponse;
      
      if (existingResponse) {
        savedResponse = await storage.updateResponse(existingResponse.id, {
          content: response,
          tone,
          length,
          aiAnalysis: analysis,
          explanationData,
        });
      } else {
        savedResponse = await storage.createResponse({
          petitionId: petition.id,
          content: response,
          tone,
          length,
          aiAnalysis: analysis,
          explanationData,
        });
      }

      // Phase 5: Complete
      sendEvent('complete', { 
        phase: 'complete',
        message: '응답 생성 완료',
        progress: 100,
        response: savedResponse,
        analysis: analysis,
        totalTokens: totalTokens
      });

      res.end();
    } catch (error) {
      console.error("Streaming response generation error:", error);
      try {
        res.write(`event: error\ndata: ${JSON.stringify({ message: "답변 생성에 실패했습니다." })}\n\n`);
        res.end();
      } catch (e) {
        res.status(500).json({ message: "답변 생성에 실패했습니다." });
      }
    } finally {
      generating.delete(req.params.id);
    }
  });


}
