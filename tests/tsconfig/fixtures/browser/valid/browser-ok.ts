export function renderLocation(element: HTMLElement): void {
  element.textContent = window.location.href;
  document.body.append(element);
}
