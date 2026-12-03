import type { Locator } from "@playwright/test";

// Geometry is the visual regression oracle, rather than OS-sensitive pixel
// snapshots. Measure text fragments as well as boxes: an element's bounding box
// alone cannot reveal text overflowing it, ellipsis, clipping, or unit overlap.
export async function measureLayout(grid: Locator) {
  return grid.evaluate((element) => {
    const tolerance = 1;
    const issues: string[] = [];
    const cards = Array.from(element.querySelectorAll<HTMLElement>('[data-testid="aicc-stat-card"]'));
    const box = (node: Element) => node.getBoundingClientRect();
    const inside = (inner: DOMRect, outer: DOMRect) =>
      inner.left >= outer.left - tolerance && inner.right <= outer.right + tolerance &&
      inner.top >= outer.top - tolerance && inner.bottom <= outer.bottom + tolerance;
    const overlaps = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > tolerance &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > tolerance;
    const fragments = (node: Element) => {
      // Element ranges may also include inline element boxes (and duplicate
      // rectangles), depending on the engine. Only measure rendered text runs.
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const rects: DOMRect[] = [];
      let text: Node | null;
      while ((text = walker.nextNode())) {
        if (!text.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(text);
        rects.push(...Array.from(range.getClientRects()).filter((rect) => rect.width && rect.height));
      }
      return rects;
    };
    const coordinates = (rect: DOMRect) => ({
      left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
      width: rect.width, height: rect.height,
    });
    const measurements = [];
    const gridBox = box(element);
    const section = element.closest('[data-testid="aicc-today-section"]')!;
    if (!inside(gridBox, box(section))) issues.push("grid outside statistics section");
    if (gridBox.left < -tolerance || gridBox.right > innerWidth + tolerance) {
      issues.push("grid outside viewport");
    }
    for (const [index, card] of cards.entries()) {
      const cardBox = box(card);
      const prefix = `card ${index + 1}`;
      if (!inside(cardBox, gridBox)) issues.push(`${prefix} outside grid`);
      if (card.scrollWidth > card.clientWidth + tolerance ||
          card.scrollHeight > card.clientHeight + tolerance) {
        issues.push(`${prefix} content overflow`);
      }
      for (const other of cards.slice(index + 1)) {
        if (overlaps(cardBox, box(other))) issues.push(`${prefix} overlaps another card`);
      }
      const textNodes = Array.from(card.querySelectorAll<HTMLElement>(
        '[data-testid="aicc-stat-label"], [data-testid="aicc-stat-value"], [data-testid="aicc-stat-unit"]',
      ));
      measurements.push({
        card: index + 1,
        box: coordinates(cardBox),
        text: textNodes.map((node) => ({
          name: node.dataset.testid,
          content: node.textContent,
          fontSize: parseFloat(getComputedStyle(node).fontSize),
          box: coordinates(box(node)),
          fragments: fragments(node).map(coordinates),
        })),
      });
      for (const node of textNodes) {
        const name = node.dataset.testid;
        // With line-height: 1, visible font ascenders/descenders may extend
        // beyond the line box without being clipped. Check vertical clipping
        // against actual text fragments and clipping ancestors below instead.
        if (node.scrollWidth > node.clientWidth + tolerance) {
          issues.push(`${prefix} ${name} text overflow`);
        }
        for (const rect of fragments(node)) {
          if (!inside(rect, cardBox)) issues.push(`${prefix} ${name} text outside card`);
          // Check all clipping ancestors, not just the text node itself.
          for (let parent: HTMLElement | null = node; parent && parent !== section; parent = parent.parentElement) {
            const style = getComputedStyle(parent);
            const parentBox = box(parent);
            if ((style.overflowX !== "visible" &&
                 (rect.left < parentBox.left - tolerance || rect.right > parentBox.right + tolerance)) ||
                (style.overflowY !== "visible" &&
                 (rect.top < parentBox.top - tolerance || rect.bottom > parentBox.bottom + tolerance))) {
              issues.push(`${prefix} ${name} text clipped`);
            }
          }
        }
      }
      for (const [textIndex, node] of textNodes.entries()) {
        for (const other of textNodes.slice(textIndex + 1)) {
          if (fragments(node).some((a) => fragments(other).some((b) => overlaps(a, b)))) {
            issues.push(`${prefix} text overlap`);
          }
        }
      }
    }
    const firstTop = cards[0]?.getBoundingClientRect().top;
    return {
      issues: [...new Set(issues)],
      viewport: { width: innerWidth, height: innerHeight, devicePixelRatio },
      grid: coordinates(gridBox),
      measurements,
      columns: cards.filter((card) => Math.abs(box(card).top - firstTop) <= tolerance).length,
      cssColumns: getComputedStyle(element).gridTemplateColumns.split(" ").length,
      cards: cards.length,
      values: cards.map((card) => card.querySelector('[data-testid="aicc-stat-value"]')!.textContent),
      units: cards.map((card) => card.querySelector('[data-testid="aicc-stat-unit"]')?.textContent ?? ""),
    };
  });
}
