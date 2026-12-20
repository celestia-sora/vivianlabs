# Read-only Google integrations for native Android

An authenticated native client can POST /api/android/plugins/{tasks|calendar|gmail}/{status|read} on the canonical production host, sending only the existing Vivian Bearer login and no Cookie, Origin, or browser Fetch Metadata headers. The native route does not synthesize the Web's Origin header or add options to the browser endpoint. It shares the existing per-provider exact owner gates, read grants, projection of fields, and rate-limit keys and budgets.

Status replies contain connected and, for Calendar, calendarRange. For Calendar read, the optional JSON body is the same bounded range/timeZone selector as on the website; other requests have no body. Read returns the existing Tasks or Workspace sanitized record envelope, with no credential, Gmail message body, arbitrary tool, or provider endpoint. See the existing Workspace and Tasks policy for date bounds, fields, quotas and OAuth.

Consent, reconnect and all writes have no native API path. Users manage consent from the full production Vivian provider page in their system browser. A previously connected, still valid read grant for the same account can be used on Android. A new Android login does not change which Google grants are present.
