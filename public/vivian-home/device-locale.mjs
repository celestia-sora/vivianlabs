/**
 * Find the first supported preferred browser language. Regional/script tags
 * like en-GB and zh-Hant map to the available English and Chinese UI packs.
 * @template {string} Locale
 * @param {readonly string[]} preferred
 * @param {readonly Locale[]} supported
 * @param {Locale} fallback
 * @returns {Locale}
 */
export function preferredUiLocale(preferred, supported, fallback) {
  for (const tag of preferred) {
    const language = tag.trim().toLowerCase().split(/[-_]/, 1)[0];
    const result = supported.find((locale) => locale === language);
    if (result !== undefined) return result;
  }
  return fallback;
}
