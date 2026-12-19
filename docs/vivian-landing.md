# Vivian public landing

The Thai landing is independently maintained at **/home** for direct sharing. It is not an app tab. The app entry at **/** handles VivianAuth callbacks, then opens **/chat**; **/chat**, **/companion**, **/more**, and **/setting** use the regular app authentication flow.

## Updating the landing

- Edit `public/vivian-home/index.html` and `public/vivian-home/styles.css`. The page uses existing local artwork and system fonts only. It needs no JavaScript, app session, or API calls.
- Keep the main action a same-origin `/chat` link. Keep asset paths rooted at `/vivian-home/` so they resolve under both entry URLs.
- Keep the real app preview labeled as an example using an imported model. The landing originally came from `celestia-sora/vivianpage` at `d6a0a32`; this rebuild is not a sync of that repository.
- The rewrite and landing-only Content Security Policy are in `next.config.ts`. Do not loosen the policy to add a landing feature.

## Check

With a local server running, set `VIVIAN_TEST_BASE` to its IPv4 loopback URL and run `node --test tests/public-home.browser.mjs`. The check exercises desktop and phone layouts, the landing security policy, the preview, and the real same-tab Chat link without JavaScript. Use `tests/auth-callback.browser.mjs` and `tests/mobile-shell.browser.mjs` for app-entry regression checks.
