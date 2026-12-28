type State = 'ready' | 'pending';

export function display(state: State): string {
  switch (state) {
    case 'ready':
      return 'Ready';
  }
  return 'Unknown';
}
