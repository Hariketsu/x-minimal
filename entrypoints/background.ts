import { KEY, sanitize } from '../lib/settings';

const RECEIVER = `${__RECEIVER__}/capture`;

// The toolbar icon and ⌥⇧R both flip x–minimal on and off. The content script
// listens to storage, so every open x.com tab follows at once.
export default defineBackground(() => {
  async function toggle() {
    const got = await browser.storage.local.get(KEY);
    const s = sanitize(got[KEY]);
    s.enabled = !s.enabled;
    await browser.storage.local.set({ [KEY]: s });
    await badge(s.enabled);
  }

  async function badge(on: boolean) {
    await browser.action.setBadgeText({ text: on ? '' : 'off' });
    await browser.action.setBadgeBackgroundColor({ color: '#111111' });
  }

  // Dev builds only (X_MINIMAL_DEV): ⌘K → "send page structure" posts one text
  // file to the maintainer's receiver (scripts/receiver.ts). A release build
  // never talks to any host but x.com (see the README).
  if (__DEV__) browser.runtime.onMessage.addListener((msg: unknown) => {
    const m = msg as { type?: string; name?: string; text?: string };
    if (m?.type !== 'rx:send' || typeof m.text !== 'string') return;
    return fetch(RECEIVER, { method: 'POST', headers: { 'content-type': 'text/plain', 'x-rx-name': m.name ?? 'page', 'x-rx-token': __RECEIVER_TOKEN__ }, body: m.text })
      .then((r) => ({ ok: r.ok, error: r.ok ? undefined : `HTTP ${r.status}` }))
      .catch((e: Error) => ({ ok: false, error: e.message }));
  });

  // ⌘K → "report a problem": open GitHub's issue form (filled in by the content script) in a tab beside this one.
  // Only this repo's new-issue form, and only from this extension's own content script.
  browser.runtime.onMessage.addListener((msg: unknown, sender) => {
    const m = msg as { type?: string; url?: string };
    if (m?.type !== 'rx:issue' || typeof m.url !== 'string' || sender.id !== browser.runtime.id) return;
    const home = (browser.runtime.getManifest().homepage_url ?? '').replace(/\/$/, '');
    if (!home.startsWith('https://github.com/') || !m.url.startsWith(`${home}/issues/new?`)) return;
    return browser.tabs.create({ url: m.url, index: sender.tab ? sender.tab.index + 1 : undefined }).then(() => true);
  });

  browser.action.onClicked.addListener(() => void toggle());
  browser.commands.onCommand.addListener((c) => {
    if (c === 'toggle') void toggle();
  });
  // Installed or updated: the badge says what is stored (nothing stored is "on").
  browser.runtime.onInstalled.addListener(async () => {
    const got = await browser.storage.local.get(KEY);
    await badge(sanitize(got[KEY]).enabled);
  });
  browser.runtime.onStartup.addListener(async () => {
    const got = await browser.storage.local.get(KEY);
    await badge(sanitize(got[KEY]).enabled);
  });
});
