export function init(): void {
  const card = document.querySelector<HTMLElement>('[data-card]');
  if (card) {
    card.dataset['ready'] = 'true';
  }
}
