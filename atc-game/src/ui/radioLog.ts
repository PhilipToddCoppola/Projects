import type { RadioMessage } from '../sim/simulation';

export class RadioLog {
  constructor(private root: HTMLOListElement) {}

  add(m: RadioMessage): void {
    const li = document.createElement('li');
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = m.time.slice(0, 4);
    const body = document.createElement('span');
    body.className = m.from;
    body.textContent = m.from === 'controller' ? `▶ ${m.text}` : m.text;
    li.append(t, body);
    this.root.appendChild(li);
    while (this.root.children.length > 100) this.root.firstElementChild?.remove();
    this.root.parentElement!.scrollTop = this.root.parentElement!.scrollHeight;
  }
}
