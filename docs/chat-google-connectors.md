# Google connectors in Vivian chat

The signed-in, configured owner sees **Google connectors** above the chat composer. It does not open Google or call a provider on load; available integrations are selected by the existing exact-owner checks on the first authenticated chat-history response. Opening the connector panel checks the selected integrations' application grant status only. It does not read any records.

Examples of supported whole-message commands:

- `ดูงาน Google Tasks` or `/tasks`: up to five open tasks from the default list.
- `เมลล่าสุด` or `/gmail`: up to five inbox thread subjects from the last seven days. No bodies and no full search.
- `วันนี้มีนัดอะไร` or `/calendar today`: today's primary calendar in the browser's time zone, if the calendar range release is available. `/calendar next7` uses the next seven calendar days. The returned date range is displayed. A dated query requires the authenticated Calendar status to advertise `calendarRange:true`, and the read response to echo a matching `calendarWindow`. Otherwise the panel offers the Calendar page rather than pretending to answer from an unbounded event list. Tomorrow and this calendar week are linked to the Calendar view; they are not silently substituted with next seven days.
- `เชื่อมอะไรอยู่`, `/connectors`, bare service names: show the connector chooser, without reading records.
- `ส่งเมล` or `/gmail send`: opens a link to the existing Gmail review UI. No automatic preparation or sending. The same applies to the explicit add-task/event shortcuts.

Normal messages, quoted instructions, hypotheticals and photo messages follow regular chat. No service names or eligibility are sent to the language model. Explicit connector command/result panels do not enter the conversation list, saved messages, exports, model, memory, browser storage or analytics payloads. Only the minimum bounded title/date projection is rendered as text. Closing the panel, switching chats/tabs or navigating destroys the visible result. The panel never accepts arbitrary API paths, queries, tool names or cross-origin destinations.

**Release**: no new environment variables, secrets, scopes or migration. Uses existing owner-only same-origin, bearer-authenticated Tasks, Calendar and Gmail routes. Merge the Calendar range patch for direct Calendar reads (without it, date requests show the connector link). The pending Gmail send release's confirmations and feature flags remain unchanged.

**Test offline**: `node --experimental-strip-types --test tests/chat-connectors.test.mjs tests/chat-history.test.mjs tests/sidebar-history-delete.test.mjs`. Build then run a loopback server and set `VIVIAN_TEST_BASE` for `node --test tests/chat-connectors.browser.mjs`. The browser test intercepts all API access before navigation and rejects any non-loopback destination.
