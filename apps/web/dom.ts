// 小型 DOM 构造工具：所有用户数据都经 textContent/value 写入，不做 HTML 拼接。
export type ElementChild = Node | string;

export interface ElementProps {
  className?: string | undefined;
  text?: string | undefined;
  attrs?: Record<string, string> | undefined;
  data?: Record<string, string> | undefined;
  style?: string | undefined;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElementProps = {},
  ...children: ElementChild[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className !== undefined) node.className = props.className;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.style !== undefined) node.setAttribute('style', props.style);
  if (props.attrs !== undefined) {
    for (const [name, value] of Object.entries(props.attrs)) node.setAttribute(name, value);
  }
  if (props.data !== undefined) {
    for (const [name, value] of Object.entries(props.data)) node.dataset[name] = value;
  }
  node.append(...children);
  return node;
}

export function clear(node: Node): void {
  while (node.firstChild !== null) node.firstChild.remove();
}

export function textPair(label: string, value: string): HTMLElement {
  return h('div', { className: 'kv' }, h('span', { text: label }), h('b', { text: value }));
}

export function option(value: string, label: string, selected: boolean): HTMLOptionElement {
  const node = h('option', { text: label });
  node.value = value;
  node.selected = selected;
  return node;
}

export function empty(text: string): HTMLElement {
  return h('p', { className: 'empty', text });
}

export function requiredElement(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!(node instanceof HTMLElement)) throw new Error(`页面缺少 #${id}`);
  return node;
}

export function formControl(id: string): HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null {
  const node = document.getElementById(id);
  if (node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement) return node;
  return null;
}

export function controlValue(id: string): string {
  return formControl(id)?.value.trim() ?? '';
}

export function reportEmpty(control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null, message: string): boolean {
  if (control === null) return false;
  if (control.value.trim() !== '') return true;
  control.setCustomValidity(message);
  control.reportValidity();
  control.addEventListener('input', () => {
    control.setCustomValidity('');
  }, { once: true });
  return false;
}
