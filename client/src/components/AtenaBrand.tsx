import "./atena-brand.css";

/** Wordmark used by the official AI ATENA website. */
export default function AtenaBrand({ inverse = false }: { inverse?: boolean }) {
  return <span className={`atena-wordmark${inverse ? " atena-wordmark-inverse" : ""}`} aria-label="AI ATENA">
    <span className="atena-wordmark-symbol" aria-hidden="true">A↗</span>
    <span className="atena-wordmark-name" aria-hidden="true">AI ATENA</span>
  </span>;
}
