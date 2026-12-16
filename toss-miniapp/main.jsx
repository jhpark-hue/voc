import React from "react";
import { createRoot } from "react-dom/client";
import { TDSMobileProvider } from "@toss/tds-mobile";
import Product, { title, color } from './voice.jsx';
import "./style.css";
document.title = title;
document.documentElement.style.setProperty("--accent", color);
const ua = navigator.userAgent;
createRoot(document.querySelector("#root")).render(
  <TDSMobileProvider
    userAgent={{
      isIOS: /iPhone|iPad/.test(ua),
      isAndroid: /Android/.test(ua),
      fontScale: 1,
    }}
  >
    <div className="wrap">
      <header>
        <i />
        {title}
      </header>
      <Product />
    </div>
  </TDSMobileProvider>,
);
