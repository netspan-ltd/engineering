export type FixtureValue = unknown;

export const parsedValue: FixtureValue = JSON.parse('{"value":1}');

export function label(name?: string): string {
  return name ?? 'Unknown';
}

function currentApi(): string {
  return 'current';
}

export const apiName = currentApi();
