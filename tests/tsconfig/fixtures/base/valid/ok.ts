interface RetryOptions {
  delay?: number;
}

export function clearDelay(options: RetryOptions): void {
  delete options.delay;
}

export function firstLength(values: string[]): number {
  return values[0]?.length ?? 0;
}

export function readLabel(labels: Record<string, string>): string {
  return labels['active'] ?? 'unknown';
}

class BaseLabel {
  label(): string {
    return 'base';
  }
}

export class ActiveLabel extends BaseLabel {
  override label(): string {
    return 'active';
  }
}

export function findLabel(enabled: boolean): string {
  if (enabled) {
    return 'active';
  }
  return 'inactive';
}

export function getStatus(code: number): string {
  switch (code) {
    case 200:
      return 'ok: success';
    case 201:
      return 'success';
    default:
      return 'error';
  }
}

export function lengthOf(value: string): number {
  return value.length;
}

export function describeFailure(run: () => string): string {
  try {
    return run();
  } catch (error) {
    return error instanceof Error ? error.message : 'unknown error';
  }
}
