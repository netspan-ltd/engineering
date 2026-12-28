export function firstLength(values: string[]) {
  const first = values[0];
  return first.length;
}

export function readLabel(labels: Record<string, string>) {
  return labels.active;
}
