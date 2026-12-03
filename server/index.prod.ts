import express, { type Request, Response, NextFunction } from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import { registerRoutes, closeRouteConnections } from "./routes";
import { drainAndSave } from "./shutdown";
import { setupAuth } from "./auth";
import { storage } from "./storage";
import { startDepartmentChangeScheduler } from "./department-change-scheduler";
import { initializeCategoriesFromHierarchy } from "./category-initializer";
import { serveStatic, log } from "./static-serve";
import { initializeTables } from "./db";
import { installRequestBodyParsers } from "./request-body";

const app = express();

// HTTPS reverse proxy(Replit, Nginx 등) 뒤에서 원래 요청 프로토콜을 신뢰합니다.
// secure: "auto"와 함께 사용하면 HTTPS에서는 Secure 쿠키, 직접 HTTP 접속에서는
// 일반 쿠키를 사용하여 두 배포 방식을 모두 지원합니다.
app.set("trust proxy", 1);

// 미처리 예외 글로벌 핸들러 - 크래시 원인 추적용
process.on('uncaughtException', (error: Error) => {
  console.error('[FATAL] Uncaught exception:', error.message);
  console.error(error.stack);
  process.exit(1);
});

process.on('unhandledRejection', (reason: unknown, promise: Promise<unknown>) => {
  console.error('[FATAL] Unhandled promise rejection:', reason);
  if (reason instanceof Error) console.error(reason.stack);
  // 프로세스는 종료하지 않고 로그만 남김
});

// Session configuration
if (!process.env.SESSION_SECRET) {
  console.error("FATAL ERROR: SESSION_SECRET environment variable is required in production!");
  console.error("Please set SESSION_SECRET environment variable to a secure random string.");
  process.exit(1);
}

const PostgresSessionStore = connectPgSimple(session);

app.use(
  session({
    store: new PostgresSessionStore({
      conString: process.env.DATABASE_URL,
      createTableIfMissing: true,
    }),
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: "auto",
      httpOnly: true,
      sameSite: "lax",
      maxAge: 24 * 60 * 60 * 1000, // 24 hours
    },
  })
);

// Initialize Passport
const passport = setupAuth(storage);
app.use(passport.initialize());
app.use(passport.session());

// Increase payload size limit for CSV bulk uploads (최대 50MB)
installRequestBodyParsers(app);

// Simple API logging for production
app.use((req, res, next) => {
  if (req.path.startsWith("/api")) {
    const start = Date.now();
    res.on("finish", () => {
      const duration = Date.now() - start;
      if (res.statusCode >= 400) {
        log(`${req.method} ${req.path} ${res.statusCode} in ${duration}ms`);
      }
    });
  }
  next();
});

(async () => {
  try {
    console.log('[server] 🚀 서버 시작 중...');

    // Initialize PostgreSQL tables (CREATE IF NOT EXISTS - safe to run on every start)
    console.log('[server] [1/6] DB 테이블 초기화 중...');
    await initializeTables().catch((error) => {
      console.warn('[server] DB table initialization warning:', error.message);
    });

    // Initialize vector store (non-blocking with fallback)
    console.log('[server] [2/6] 벡터 스토어 초기화 중 (백그라운드)...');
    const { vectorStore } = await import("./vector-store");
    vectorStore.initialize().catch((error) => {
      console.warn('[server] Vector store initialization failed, app will use fallback mode:', error.message);
    });

    // Initialize license from environment variable if set
    console.log('[server] [3/6] 라이선스 초기화 중...');
    const { initializeLicenseFromEnv } = await import("./license-init");
    await initializeLicenseFromEnv().catch((error) => {
      console.warn('[server] License initialization warning:', error.message);
    });

    // Initialize AI-PMP VOC petition categories
    console.log('[server] [4/6] 민원 분류 카테고리 초기화 중...');
    await initializeCategoriesFromHierarchy().catch((error) => {
      console.warn('[server] Category initialization failed:', error.message);
    });

    // Register routes (includes local-llm initialization)
    console.log('[server] [5/6] 라우트 등록 및 AI 모델 초기화 중...');
    const server = await registerRoutes(app);

    // Start department change scheduler
    startDepartmentChangeScheduler();

    app.use((err: any, req: Request, res: Response, next: NextFunction) => {
      if (res.headersSent) {
        return next(err);
      }

      const status = err.status || err.statusCode || 500;
      const message = err.message || "Internal Server Error";
      console.error(`[server] ${req.method} ${req.path} failed (${status}):`, err);
      res.status(status).json({ message });
    });

    // Production mode: serve static files (no vite)
    console.log('[server] [6/6] 정적 파일 서빙 설정 중...');
    serveStatic(app);

    // ALWAYS serve the app on the port specified in the environment variable PORT
    const port = parseInt(process.env.PORT || '5000', 10);
    server.listen({
      port,
      host: "0.0.0.0",
      reusePort: true,
    }, () => {
      log(`serving on port ${port}`);
      console.log('[server] ✅ 서버 준비 완료! http://0.0.0.0:' + port);
    });

    // 배포 교체·컨테이너 종료 시 디바운스 대기 중인 스냅샷을 즉시 저장합니다.
    let shuttingDown = false;
    const gracefulShutdown = async (signal: string) => {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log(`[server] ${signal} 수신 - 스냅샷 저장 후 종료...`);
      try {
        await drainAndSave(server, () => closeRouteConnections(server), () => storage.flushSnapshotAsync());
      } catch (error) {
        console.error('[server] 종료 전 스냅샷 저장 실패:', error);
        process.exit(1);
      }
      process.exit(0);
    };
    process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
    process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
  } catch (error: any) {
    console.error('[server] ❌ 서버 시작 실패:', error.message);
    console.error(error.stack);
    process.exit(1);
  }
})();
