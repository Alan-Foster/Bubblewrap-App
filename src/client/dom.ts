type Child = Node | string | undefined | false;
type Props = {
  class?: string;
  id?: string;
  type?: string;
  role?: string;
  title?: string;
  hidden?: boolean;
  disabled?: boolean;
  onclick?: (event: MouseEvent) => void;
  [attribute: `aria-${string}` | `data-${string}`]: string;
};

/** Makes an element. Text is always added as text, never as HTML. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (name === 'onclick')
      node.addEventListener('click', value as EventListener);
    else node.setAttribute(name, value === true ? '' : String(value));
  }
  node.append(
    ...children.filter((child): child is Node | string => Boolean(child))
  );
  return node;
}

export function button(
  label: string,
  onclick: (event: MouseEvent) => void,
  style = 'button'
): HTMLButtonElement {
  return el('button', { type: 'button', class: style, onclick }, label);
}

export const number = (value: number): string =>
  Math.round(value).toLocaleString('en-US');

export const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => window.setTimeout(resolve, ms));

export const calm = (): boolean =>
  matchMedia('(prefers-reduced-motion: reduce)').matches;
