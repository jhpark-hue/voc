// These 28 syllables collectively exercise every modern leading consonant
// (19), vowel (21), and trailing consonant (27), including a no-final LV.
// NFD must reach the browser unchanged: normalizing it here would hide bugs.
export const modernSyllables = Array.from({ length: 28 }, (_, index) =>
  String.fromCodePoint(0xac00 + ((index % 19) * 21 + index % 21) * 28 + index)).join("");
export const hangulSample = `가나다 민원 상담 ${modernSyllables}`;
export const hangulGraphemes = [...new Set(
  [...new Intl.Segmenter("ko", { granularity: "grapheme" }).segment(
    `${hangulSample} ${hangulSample.normalize("NFD")}`)]
    .map(({ segment }) => segment)
    .filter((segment) => /\p{Script=Hangul}/u.test(segment)),
)];

// A middle LV(T) cluster ensures adjacent successful clusters cannot conceal
// one omitted syllable. Removing its composed cmap entry must also reject NFD.
export const omittedGrapheme = "담";
