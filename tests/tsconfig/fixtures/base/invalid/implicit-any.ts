export function lengthOf(value) {
  return value.length;
}

export function describeFailure(run: () => string) {
  try {
    return run();
  } catch (error) {
    return error.message;
  }
}
