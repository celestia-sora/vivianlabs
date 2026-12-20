# Vivian Android private updates

Production must provide `VIVIAN_ANDROID_RELEASE_OWNER_ID` (verified Vivian Auth user ID), the existing `VIVIAN_GOOGLE_CALENDAR_OWNER_EMAIL` (the same confirmed account), and a server-only `VIVIAN_ANDROID_RELEASE_GITHUB_TOKEN` (fine-grained for **celestia-sora/vivianapp only**, Contents: Read). No component should store that GitHub token in the app, browser, repository, build artifact, or logs. The proxy is disabled in other environments and whenever any required setting is absent.

Authenticated owner GET `/api/android/releases/latest` returns minimal GitHub-like metadata for the single stable, uploaded `vivian-vX.Y.Z.apk` asset, including the SHA-256 and a canonical Vivian download URL. The latest matching APK must be at most 100 MiB. Authenticated owner GET `/api/android/releases/download/vX.Y.Z` streams that release only. Non-owner is not found; missing or invalid app auth needs sign-in. API credentials are not forwarded to GitHub's asset CDN; there is no client-visible redirect.

Optional production pins: set both `VIVIAN_ANDROID_RELEASE_APPROVED_TAG` (e.g. `v1.1.0`) and `VIVIAN_ANDROID_RELEASE_APPROVED_SHA256` (with `sha256:` prefix) to make the deployment expose only that exact reviewed latest release. Either value without the other fails closed. Leave both unset for automatic latest stable releases signed by the existing Android CI key. The client should reject unsigned or wrong-signer APKs before handing them to the system installer.

Fresh Google OAuth grants continue to use a real browser session. The separate Android bridge supports only narrow commands: `camera`, `browser-connect`, and `app-update`.
