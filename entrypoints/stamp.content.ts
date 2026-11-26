// Runs in the page's own world, before X's code. The stylesheet names X's
// test ids and roles by attributes of their own (data-rxt-*, data-rxr-*; see
// "Unique names" in x.content/index.ts). Those must be on an element by the
// time the browser first styles it. X builds a post and measures it in one
// go, before any observer can run, so a stamp added by the observer came one
// style pass late: every post was styled twice. Here the stamp is written in
// the same call that writes data-testid or role. It reads nothing but the
// list of names the content script leaves on <html>, and changes nothing else
// (one exception, for inline event handlers, is explained where it is made).
export default defineContentScript({
  matches: ['https://x.com/*', 'https://twitter.com/*', 'https://pro.x.com/*'],
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    type Pat = { name: string; op: string; v: string; attr: string };
    let exact: Record<string, string> | null = null;
    let pats: Pat[] = [];
    let seen = '';
    const load = () => {
      const raw = document.documentElement.getAttribute('data-rx-alias') ?? '';
      if (raw === seen) return;
      seen = raw;
      try {
        const j = JSON.parse(raw) as { exact: Record<string, string>; pats: Pat[] };
        exact = j.exact;
        pats = j.pats;
      } catch {
        exact = null;
        pats = [];
      }
    };
    const aliases = (name: string, val: string): string[] => {
      const out: string[] = [];
      const e = exact![`${name}=${val}`];
      if (e) out.push(e);
      for (const p of pats) if (p.name === name && (p.op === '^' ? val.startsWith(p.v) : p.op === '$' ? val.endsWith(p.v) : val.includes(p.v))) out.push(p.attr);
      return out;
    };
    const set = Element.prototype.setAttribute;
    // One question the content script cannot answer from the page: is this
    // quoted text a long post cut short? X's own data on the element says so
    // (note_tweet.is_expandable). Read on request, one element at a time;
    // the only thing written is a mark on that element.
    document.addEventListener(
      'rx:long',
      (e) => {
        try {
          const el = e.target as Element;
          const key = Object.keys(el).find((k) => k.startsWith('__reactFiber'));
          let f = key ? (el as unknown as Record<string, { return?: unknown; memoizedProps?: Record<string, unknown> }>)[key] : undefined;
          for (let i = 0; i < 45 && f; i++, f = f.return as typeof f) {
            const t = f.memoizedProps?.tweet as { note_tweet?: { is_expandable?: boolean } } | undefined;
            if (!t || typeof t !== 'object') continue;
            if (t.note_tweet?.is_expandable) set.call(el, 'data-rx-longq', '');
            break;
          }
        } catch {
          /* never in X's way */
        }
      },
      true,
    );
    const remove = Element.prototype.removeAttribute;
    const get = Element.prototype.getAttribute;
    Element.prototype.setAttribute = function (this: Element, name: string, value: string) {
      // Inline event handlers (setAttribute('oninput', …)): X's own framework
      // writes one on a spare element to test for event support, and x.com's
      // content security policy refuses it, as it would without this script.
      // But Chrome files that refusal under whichever extension has a frame
      // on the stack, and it turned up on this extension's Errors page. Such
      // a call is handed to the browser as a microtask instead, with no
      // script of ours on the stack. The handler never runs on x.com either
      // way; the attribute text lands a moment later rather than at once.
      if (typeof name === 'string' && name.length > 2 && (name.charCodeAt(0) | 32) === 111 && (name.charCodeAt(1) | 32) === 110) {
        queueMicrotask(set.bind(this, name, value));
        return;
      }
      if (name === 'data-testid' || name === 'role' || name === 'aria-label' || name === 'aria-modal') {
        load();
        if (exact) {
          try {
            const old = get.call(this, name);
            const next = String(value);
            if (old !== next) {
              if (old) for (const a of aliases(name, old)) remove.call(this, a);
              for (const a of aliases(name, next)) set.call(this, a, '');
            }
          } catch {
            /* never in X's way */
          }
        }
      }
      return set.call(this, name, value);
    };
  },
});
