// libuv 스레드풀 크기 확장 (bcrypt 동시 처리용) — 반드시 첫 번째 줄에 위치해야 함
if (!process.env.UV_THREADPOOL_SIZE) {
  process.env.UV_THREADPOOL_SIZE = '16';
}

import express, { type Request, Response, NextFunction } from "express";
import session from "express-session";
import { execFile } from "child_process";
import { registerRoutes, closeRouteConnections } from "./routes";
import { drainAndSave } from "./shutdown";
import { setupAuth } from "./auth";
import { storage } from "./storage";
import { startDepartmentChangeScheduler } from "./department-change-scheduler";
import { initializeCategoriesFromHierarchy } from "./category-initializer";
import { serveStatic, log } from "./static-serve";
import { installRequestBodyParsers } from "./request-body";

// Parquet 처리용 Python 패키지 사전 설치 (비동기, 서버 시작에 영향 없음)
function preInstallPythonPackages() {
  const script = `
import sys, subprocess, importlib
packages = ['pyarrow', 'pandas']
for pkg in packages:
    try:
        importlib.import_module(pkg)
    except ImportError:
        strategies = [
            [sys.executable, '-m', 'pip', 'install', '--break-system-packages', '--no-cache-dir', '-q', pkg],
            [sys.executable, '-m', 'pip', 'install', '--user', '--no-cache-dir', '-q', pkg],
            [sys.executable, '-m', 'pip', 'install', '--no-cache-dir', '-q', pkg],
        ]
        for cmd in strategies:
            r = subprocess.run(cmd, capture_output=True)
            if r.returncode == 0:
                print(f'[pre-install] {pkg} 설치 완료')
                break
        else:
            print(f'[pre-install] {pkg} 설치 실패 - 수동 설치 필요: pip install {pkg}')
`;
  execFile('python3', ['-c', script], { timeout: 300000 }, (err, stdout, stderr) => {
    if (stdout) console.log('[python-preinstall]', stdout.trim());
    if (err && !stdout) console.warn('[python-preinstall] 패키지 사전 설치 실패:', err.message);
  });
}

// 전역 EPIPE 에러 핸들링 (Python subprocess stdin 관련)
process.on('uncaughtException', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') {
    console.warn('[server] EPIPE error caught globally - subprocess pipe closed unexpectedly');
    // EPIPE는 복구 가능한 에러이므로 프로세스 종료하지 않음
    return;
  }
  console.error('[server] Uncaught Exception:', error);
  // 다른 uncaughtException은 정상적으로 처리
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[server] Unhandled Rejection at:', promise, 'reason:', reason);
});

const app = express();

// Session configuration
const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) throw new Error("SESSION_SECRET is required");

app.use(
  session({
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: false,
      httpOnly: true,
      sameSite: 'lax', // Replit 웹뷰 호환성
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
    // Parquet 처리용 Python 패키지 사전 설치 (비동기, 서버 시작에 영향 없음)
    preInstallPythonPackages();

    // Initialize vector store (non-blocking with fallback)
    const { vectorStore } = await import("./vector-store");
    vectorStore.initialize().catch((error) => {
      console.warn('[server] Vector store initialization failed, app will use fallback mode:', error.message);
    });
    
    // Initialize license from environment variable if set
    const { initializeLicenseFromEnv } = await import("./license-init");
    await initializeLicenseFromEnv();
    
    // Initialize AI-PMP VOC petition categories
    await initializeCategoriesFromHierarchy().catch((error) => {
      console.warn('[server] Category initialization failed:', error.message);
    });
    
    const server = await registerRoutes(app);

    // Start department change scheduler
    startDepartmentChangeScheduler();

    app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
      const status = err.status || err.statusCode || 500;
      const message = err.message || "Internal Server Error";

      res.status(status).json({ message });
      throw err;
    });

    // importantly only setup vite in development and after
    // setting up all the other routes so the catch-all route
    // doesn't interfere with the other routes
    if (app.get("env") === "development") {
      // 개발 모드에서만 vite 동적 로드 (프로덕션에서는 vite 패키지 불필요)
      const { setupVite } = await import("./vite");
      await setupVite(app, server);
    } else {
      serveStatic(app);
    }

    // ALWAYS serve the app on the port specified in the environment variable PORT
    // Other ports are firewalled. Default to 5000 if not specified.
    // this serves both the API and the client.
    // It is the only port that is not firewalled.
    const port = parseInt(process.env.PORT || '5000', 10);
    server.listen({
      port,
      host: "0.0.0.0",
      reusePort: true,
    }, () => {
      log(`serving on port ${port}`);
    });

    // 종료 시 스냅샷 즉시 저장 (디바운스 타이머 소실 방지)
    let shuttingDown = false;
    const gracefulShutdown = async (signal: string) => {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log(`[server] ${signal} 수신 - 스냅샷 저장 후 종료...`);
      try {
        await drainAndSave(server, () => closeRouteConnections(server), () => storage.flushSnapshotAsync());
      } catch (error) {
        console.error('[server] 종료 처리 실패:', error);
        process.exit(1);
      }
      process.exit(0);
    };
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('SIGINT',  () => gracefulShutdown('SIGINT'));

  } catch (error: any) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
})();
