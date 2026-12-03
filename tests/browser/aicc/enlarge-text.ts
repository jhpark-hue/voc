import type { Page } from "@playwright/test";

// Text-only enlargement using the engines' native CSS font-size layout.
// Snapshot first: changing parents while reading children would compound
// inherited sizes. Fixed px fonts must grow too (root font-size alone won't).
// Do not change widths, padding, wrapping, overflow, or transforms.
export async function enlargeText(page: Page, factor = 2) {
  if (!Number.isFinite(factor) || factor < 2) {
    throw new Error("Accessibility coverage requires at least 200% text size");
  }
  await page.evaluate((scale) => {
    const sizes = Array.from(document.querySelectorAll<HTMLElement>("html, body, body *"))
      .filter((node) => node instanceof HTMLElement)
      .map((node) => ({ node, size: parseFloat(getComputedStyle(node).fontSize) }));
    for (const { node, size } of sizes) {
      node.style.setProperty("font-size", `${size * scale}px`, "important");
    }
  }, factor);
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Wait for the new layout before taking geometry and screenshots.
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
}
