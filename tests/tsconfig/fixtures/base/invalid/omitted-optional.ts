interface RetryOptions {
  delay?: number;
}

export function clearDelay(options: RetryOptions): void {
  options.delay = undefined;
}
