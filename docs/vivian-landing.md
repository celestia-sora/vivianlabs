# Vivian public landing
The app serves the original Vivianpage at **/home** for direct sharing. It is not an app tab. The app entry at **/** handles VivianAuth callbacks, then opens **/chat**; **/chat**, **/companion**, **/more**, and **/setting** use the regular app authentication flow.

## Updating the landing
Source: celestia-sora/vivianpage at d6a0a32. Keep the origin repository separate.
- Copy index.html, styles.css, app.js and the three JPEGs to public/vivian-home, with JPEGs under assets/.
- In the copied HTML and JS, root landing assets under /vivian-home/. Keep existing local section links. Point links into the app at /chat.
- Keep the original inline initialization in init.js and use the pinned, local Lenis 1.3.26 browser bundle with its MIT license. Do not load a third-party script into the app origin. The original Google Fonts stay allowed on this page.
- Landing scripts must not use app login state or app APIs. The Next.js rewrite and landing-only CSP are defined in next.config.ts.

## Check
On the running loopback server, set VIVIAN_TEST_BASE to its IPv4 URL and run `node --test tests/public-home.browser.mjs tests/auth-callback.browser.mjs tests/mobile-shell.browser.mjs`.
