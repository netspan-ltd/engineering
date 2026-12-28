export function findLabel(enabled: boolean) {
  if (enabled) {
    return 'active';
  }
}

export function getStatus(code: number): string {
  let prefix = '';
  switch (code) {
    case 200:
      prefix = 'ok: ';
    case 201:
      return `${prefix}success`;
    default:
      return 'error';
  }
}
