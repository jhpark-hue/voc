import passport from "passport";
import { Strategy as LocalStrategy } from "passport-local";
import * as bcrypt from "bcrypt";
import type { IStorage } from "./storage";
import type { User } from "@shared/schema";

export function setupAuth(storage: IStorage) {
  passport.use(
    new LocalStrategy(async (username, password, done) => {
      try {
        const user = await storage.getUserByUsername(username);
        
        if (!user || user.isActive !== "true") {
          return done(null, false, { message: "사용자를 찾을 수 없습니다." });
        }

        const isValidPassword = await bcrypt.compare(password, user.password);
        
        if (!isValidPassword) {
          return done(null, false, { message: "비밀번호가 올바르지 않습니다." });
        }

        return done(null, user);
      } catch (error) {
        return done(error);
      }
    })
  );

  passport.serializeUser((user, done) => {
    done(null, (user as User).id);
  });

  passport.deserializeUser(async (id: string, done) => {
    try {
      const user = await storage.getUser(id);
      done(null, user?.isActive === "true" ? user : false);
    } catch (error) {
      done(error);
    }
  });

  return passport;
}
