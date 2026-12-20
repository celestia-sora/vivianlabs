# Vivian public landing

**/home** is a separately shareable public page. It is not an app tab. **/** still handles VivianAuth callbacks, then leads to **/chat**. The Iroha artwork is a landing identity, not a bundled model or a replacement for Vivian inside the app.

## Editing this page

- `public/vivian-home/index.html` contains complete Thai copy that works without JavaScript. `locale.js` translates it into English, Japanese, Korean, or Simplified Chinese using the saved `vivian-app-locale` preference, or matching the device's first supported preference if no choice has been saved. `device-locale.mjs` shares the same rules with app Settings and falls back to Thai; automatic detection never saves a choice or changes reply language. The Mixed reply mode uses the existing internal `global` value. Keep keys and alt text aligned.
- `styles.css` handles desktop, tablet and phone layouts, OS color scheme and reduced motion. The 3:1 hero artwork spans the desktop composition; the phone crop is above the text. The optimized WebP assets are local to this landing. The existing real app screenshot is labeled as an example with an imported model. No model files or new dependencies are involved.
- Keep a single same-origin primary action to `/chat`, with absolute landing asset paths under `/vivian-home/`. The dedicated rewrite and content security policy live in `next.config.ts`. The page uses no session, API calls, remote fonts or third-party embeds.
- The comparison cards use four consistent categories (language, character, memory and ways to chat) and link to source documentation under a native disclosure. Colors are category markers, never scores; mark unverified claims explicitly. Recheck named products’ [Character.AI](https://character.ai/about), [Replika](https://replika.com/ai-partner), and [Kindroid](https://kindroid.ai/v2/docs/memory/) pages before changing claims; check Vivian’s local model controls, reply language routing, photo chat and account tier constants for first-party claims.
- This page originates from `celestia-sora/vivianpage` but is maintained independently in this repo.

## Verification

With the local app running, set `VIVIAN_TEST_BASE` to its IPv4 loopback URL and run `node --test tests/public-home.browser.mjs`. Optional: set `VIVIAN_TEST_SCREENSHOTS` to an existing directory to save the hero, full landing and comparison section. Tests verify CSP, no external or authenticated requests, the five UI locales, comparison links, FAQ disclosures, responsive sizing and the no-JavaScript chat entry. App-entry regression coverage is in `tests/auth-callback.browser.mjs` and `tests/mobile-shell.browser.mjs`.
