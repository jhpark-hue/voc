import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import "./login.css";

export default function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const { user, login } = useAuth();
  const [, setLocation] = useLocation();
  const { toast } = useToast();

  useEffect(() => {
    if (user) setLocation("/");
  }, [user, setLocation]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    try {
      await login(username, password);
      toast({ title: "로그인 성공", description: "환영합니다!" });
      setLocation("/");
    } catch (error: any) {
      toast({
        title: "로그인 실패",
        description: error.message || "아이디 또는 비밀번호를 확인해주세요.",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <main className="aat-login-page">
      <a className="aat-login-skip" href="#login-form">
        로그인 폼으로 바로가기
      </a>

      <aside className="aat-login-rail" aria-label="A²T• AI-PMP">
        <div className="aat-login-brand">
          <span className="aat-login-wordmark" aria-label="A²T•">
            A<sup>2</sup>T<span className="aat-login-brand-dot">•</span>
          </span>
          <span className="aat-login-product">AI-PMP</span>
        </div>
        <div className="aat-login-rail-rule" />
        <p className="aat-login-rail-caption">계정으로 로그인하세요</p>
      </aside>

      <section className="aat-login-workspace" aria-label="로그인">
        <header className="aat-login-mobile-brand">
          <span className="aat-login-wordmark" aria-label="A²T•">
            A<sup>2</sup>T<span className="aat-login-brand-dot">•</span>
          </span>
          <span className="aat-login-product">AI-PMP</span>
        </header>

        <div className="aat-login-content">
          <section className="aat-login-card">
            <div className="aat-login-card-heading">
              <span className="aat-login-eyebrow">AI-PMP</span>
              <h1>로그인</h1>
              <p>아이디와 비밀번호를 입력해 주세요.</p>
            </div>

            <form
              className="aat-login-form"
              id="login-form"
              onSubmit={handleSubmit}
              aria-label="로그인 폼"
            >
              <div className="aat-login-fields">
                <div className="aat-login-field">
                  <label className="aat-login-label" htmlFor="username">
                    아이디
                  </label>
                  <input
                    className="aat-login-input"
                    id="username"
                    name="username"
                    data-testid="input-username"
                    type="text"
                    placeholder="아이디를 입력하세요"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                    autoComplete="username"
                    disabled={isLoading}
                  />
                </div>

                <div className="aat-login-field">
                  <label className="aat-login-label" htmlFor="password">
                    비밀번호
                  </label>
                  <input
                    className="aat-login-input"
                    id="password"
                    name="password"
                    data-testid="input-password"
                    type="password"
                    placeholder="비밀번호를 입력하세요"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                    disabled={isLoading}
                  />
                </div>
              </div>

              <button
                className="aat-login-submit"
                type="submit"
                data-testid="button-login"
                disabled={isLoading}
              >
                {isLoading ? "로그인 중..." : "로그인"}
              </button>
            </form>
          </section>
        </div>

        <footer className="aat-login-footer">
          <span className="aat-login-footer-mark">A²T•</span>
          <span>AI-PMP</span>
        </footer>
      </section>
    </main>
  );
}
