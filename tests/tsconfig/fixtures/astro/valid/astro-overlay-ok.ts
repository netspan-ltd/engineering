const counts: number[] = [1, 2, 3];

// Array.prototype.findLast is an ES2023 library API.
export const lastAboveOne: number | undefined = counts.findLast((n) => n > 1);

export function readLabels(): string[] {
  const labels: string[] = [];
  // NodeList iteration is DOM iterable API (TypeScript 6.0 declares it inside lib.dom).
  for (const el of document.querySelectorAll<HTMLElement>('[data-label]')) {
    labels.push(el.dataset['label'] ?? '');
  }
  return labels;
}
