import "./auth-chrome.css";

export default function SiteFooter() {
  return (
    <footer className="aat-chrome-footer">
      <div className="aat-footer-inner">
        <div className="aat-footer-brand">
          <span className="aat-footer-mark" aria-hidden="true">A²T</span>
          <div>
            <strong>A²T / AI-PMP</strong>
            <span>AI 기반 민원관리 시스템</span>
          </div>
        </div>
        <div className="aat-footer-note"><strong>AI ATENA</strong><br />A²T AI-PMP · 민원 업무 플랫폼</div>
      </div>
    </footer>
  );
}
