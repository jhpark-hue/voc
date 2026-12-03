import type { Request, Response, NextFunction } from "express";
import type { User } from "@shared/schema";

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.isAuthenticated()) {
    return res.status(401).json({ message: "인증이 필요합니다." });
  }
  next();
}

export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "인증이 필요합니다." });
    }
    
    const user = req.user as User;
    if (!roles.includes(user.role)) {
      return res.status(403).json({ message: "권한이 없습니다." });
    }
    
    next();
  };
}

export function requireDepartmentAccess(req: Request, res: Response, next: NextFunction) {
  if (!req.isAuthenticated()) {
    return res.status(401).json({ message: "인증이 필요합니다." });
  }
  
  const user = req.user as User;
  
  // Admin has access to all departments
  if (user.role === "admin") {
    return next();
  }
  
  // Department users can only access their own department's petitions
  // This middleware expects req.params to have petition data or department filter
  // The actual filtering will be done in the route handler
  next();
}
