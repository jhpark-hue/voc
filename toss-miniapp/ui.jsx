import React from "react";
import { Button } from "@toss/tds-mobile";
export function Action({ children, onClick, disabled = false }) {
  return (
    <Button size="xlarge" display="block" disabled={disabled} onClick={onClick}>
      {children}
    </Button>
  );
}
export function Field({ label, value, set, placeholder, max = 2000 }) {
  return (
    <label>
      {label}
      <textarea
        maxLength={max}
        value={value}
        placeholder={placeholder}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
}
export function Choices({ items, value, set }) {
  return (
    <div className="choices">
      {items.map((x) => (
        <button key={x} aria-pressed={value === x} onClick={() => set(x)}>
          {x}
        </button>
      ))}
    </div>
  );
}
export function Back({ reset }) {
  return (
    <button className="back" onClick={reset}>
      다시 입력하기
    </button>
  );
}
