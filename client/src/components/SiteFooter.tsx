import "./auth-chrome.css";
import AtenaBrand from "./AtenaBrand";

export default function SiteFooter() {
  return (
    <footer className="aat-chrome-footer">
      <div className="aat-footer-inner">
        <a className="aat-footer-brand" href="https://www.aiatena.com" target="_blank" rel="noopener noreferrer" aria-label="AI ATENA 공식 홈페이지 (새 창)"><AtenaBrand /></a>
        <div className="aat-footer-note"><strong>AI-PMP · 통합 민원관리</strong><span>주식회사 에이아이아테나 · © {new Date().getFullYear()} AI ATENA</span></div>
      </div>
    </footer>
  );
}
