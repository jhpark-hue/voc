import type { Locator } from "@playwright/test";

// Keep the layout oracle's 1px tolerance and text-run/clipping-ancestor
// rules. Line boxes alone are not glyph clipping, and vertical scrolling is OK.
export async function measureStatisticsFeedback(section: Locator) {
  return section.evaluate((root) => {
    const tolerance = 1;
    const issues: string[] = [];
    const box = (node: Element) => node.getBoundingClientRect();
    const coordinates = (r: DOMRect) => ({
      left: r.left, right: r.right, top: r.top, bottom: r.bottom,
      width: r.width, height: r.height,
    });
    const inside = (a: DOMRect, b: DOMRect) =>
      a.left >= b.left - tolerance && a.right <= b.right + tolerance &&
      a.top >= b.top - tolerance && a.bottom <= b.bottom + tolerance;
    const overlaps = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > tolerance &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > tolerance;
    const fragments = (node: Element) => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const rects: DOMRect[] = [];
      let text: Node | null;
      while ((text = walker.nextNode())) {
        if (!text.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(text);
        rects.push(...Array.from(range.getClientRects()).filter((r) => r.width && r.height));
      }
      return rects;
    };
    const alert = root.querySelector('[role="alert"]');
    const previous = root.querySelector('[aria-label="마지막 정상 조회 통계"]');
    // Warning includes the surrounding explanation as well as the nested time.
    // Exclude nested time from pairwise overlap checks with its own parent.
    const targets = [
      ...Array.from(alert?.querySelectorAll("div, button") ?? []),
      ...(previous?.firstElementChild ? [previous.firstElementChild] : []),
      ...Array.from(previous?.querySelectorAll("strong, time") ?? []),
    ];
    for (const [index, node] of targets.entries()) {
      const rects = fragments(node);
      if (!rects.length) issues.push(`feedback ${index} has no rendered text`);
      for (const rect of [box(node), ...rects]) {
        if (!inside(rect, box(root))) issues.push(`feedback ${index} outside section`);
        if (rect.left < -tolerance || rect.right > innerWidth + tolerance) {
          issues.push(`feedback ${index} outside viewport`);
        }
      }
      for (const rect of rects) {
        for (let parent: Element | null = node; parent; parent = parent.parentElement) {
          const style = getComputedStyle(parent);
          const bounds = box(parent);
          // Document scrolling is allowed; clipping by any other ancestor is not.
          if (parent === document.body || parent === document.documentElement) continue;
          if ((style.overflowX !== "visible" &&
               (rect.left < bounds.left - tolerance || rect.right > bounds.right + tolerance)) ||
              (style.overflowY !== "visible" &&
               (rect.top < bounds.top - tolerance || rect.bottom > bounds.bottom + tolerance))) {
            issues.push(`feedback ${index} text clipped`);
          }
        }
        // Like measure-layout, do not mistake font ascenders outside a line
        // box for clipping. Vertical loss is judged by clipping ancestors.
        if (node.tagName === "BUTTON" &&
            (rect.left < box(node).left - tolerance || rect.right > box(node).right + tolerance)) {
          issues.push(`feedback ${index} text outside button horizontally`);
        }
      }
      for (const other of targets.slice(index + 1)) {
        if (node.contains(other) || other.contains(node)) continue;
        if (rects.some((a) => fragments(other).some((b) => overlaps(a, b)))) {
          issues.push(`feedback ${index} text overlap`);
        }
      }
    }
    if (alert && previous && overlaps(box(alert), box(previous))) {
      issues.push("error overlaps previous statistics");
    }
    return {
      issues: [...new Set(issues)],
      viewport: { width: innerWidth, height: innerHeight, devicePixelRatio },
      measurements: targets.map((node) => ({
        content: node.textContent,
        fontSize: parseFloat(getComputedStyle(node).fontSize),
        box: coordinates(box(node)),
        fragments: fragments(node).map(coordinates),
      })),
    };
  });
}
