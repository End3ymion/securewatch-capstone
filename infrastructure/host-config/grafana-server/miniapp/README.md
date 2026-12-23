# SecureWatch customer Mini App (test version)

Customers open it from Telegram and see **only their own company's alerts**.
They can answer **"Not us" / "This was us" / "Contact SOC"**. Answers go to the SOC group.
Customers can never block or delete anything.

Fake data for two tenants (`alerts.json`): **ABC-Group** and **DEF-Bank**.

| File | What it is |
|---|---|
| `server.js` | Bot + API + security checks (no npm packages, Node 20+) |
| `public/index.html` | The Mini App screens |
| `tenants.json` | Which Telegram user IDs belong to which customer (copy from `tenants.example.json`) |
| `alerts.json` | Fake alerts (later: Wazuh indexer) |

## Security built in
- Every request: Telegram `initData` HMAC check + max age 1 hour
- User → tenant mapping on the server; unknown users get 403
- Another tenant's alert returns 404 (doesn't reveal it exists)
- One answer per alert (409 on a second); every answer logged
- All alert text rendered with `textContent` (no XSS)

## Tests to show in the report
| Test | Expected |
|---|---|
| ABC user opens app | Only A42, A41, A40 |
| DEF user opens app | Only D17, D16 |
| User not in tenants.json | "not linked to a SecureWatch customer" (403) |
| Open URL in a normal browser | "Please open SecureWatch from Telegram" |
| `curl <url>/api/alerts` | 401 |
| ABC user answers D17 via API | 404 |
| Answer twice | 409 |

## Later: connect to the capstone
1. `alerts.json` → query the Wazuh indexer with each tenant's own account (`abcgroup_user`, …)
2. `SHUFFLE_WEBHOOK_URL` → Shuffle adds the answer to the IRIS case
3. Shuffle's `telegram_notify` adds the button: `https://t.me/<bot>/<short_name>?startapp=<alertId>`
4. Deploy on the Grafana EC2 behind HTTPS (Caddy) with a domain + Elastic IP

## New in v3
- **English / Khmer** (Settings → Language; defaults to the user's Telegram language, saved per user)
- **Follows Telegram's light/dark theme**
- **Filters** by status (All / Needs answer / Open / Resolved) and severity
- **Message SOC**: typed message (max 500 chars, max 5 per 10 min per user), optionally linked to an alert
- **Notification settings per company**: High / Medium / Low on or off. **Critical is always on.**
  Changes are logged and posted to the SOC group.
- Answers and settings are saved in `data/state.json` (Docker volume `miniapp_data`), so they survive restarts

## For the Shuffle teammate
Before sending a customer alert, check the company's settings:
```
GET https://app.beydasecurity.com/internal/notify-prefs?tenant=ABC-Group
Header: x-internal-key: <INTERNAL_API_KEY>
→ {"notify":{"critical":true,"high":true,"medium":true,"low":false}, ...}
```
Send the alert only if `notify[<severity>]` is true. Wrong/missing key → 404.

### Send each real alert to the Mini App (`/api/ingest`)
Add one HTTP node in Shuffle, **before** the Telegram notify node:
```
POST https://app.beydasecurity.com/api/ingest
Header: x-internal-key: <INTERNAL_API_KEY>
Header: Content-Type: application/json
Body:
{
  "id":       "<Wazuh alert id, e.g. 1795932601.3237152>",
  "tenant":   "ABC-Group",
  "level":    10,
  "title":    "<rule description>",
  "agent":    "<agent name>",
  "srcip":    "<source IP, optional>",
  "time":     "<alert timestamp>",
  "caseId":   "<IRIS alert/case id, optional>",
  "summary":  "<plain-language explanation, optional>"
}
```
Reply (201 new / 200 updated):
```
{"ok":true,"id":"1795932601_3237152","severity":"high","notify":true,
 "link":"https://t.me/<bot>/app?startapp=1795932601_3237152"}
```
- Use `link` as the **View details** button in the Telegram message:
  `reply_markup: {"inline_keyboard":[[{"text":"View details","url":"<link>"}]]}`
- `notify` = whether this customer wants alerts of this severity (skip the Telegram message if false).
- Severity from Wazuh level: 13+ critical, 10–12 high, 7–9 medium, below 7 low (or send `"severity"` yourself).
- Dots in the Wazuh ID are changed to `_` automatically (Telegram links don't allow dots).
- Unknown tenant → 400. Missing/wrong key → 404. Same id again → updates, no duplicate.
- Set `SHOW_DEMO_ALERTS=false` in `.env` once real alerts flow, to hide the fake demo alerts.

## Support tickets (like Discord "open a ticket")
- Customer: private chat with the bot → **🎫 Create ticket** (or `/ticket <problem>`), or **Message SOC** in the Mini App.
- Bot creates a topic `#12 · ABC-Group · subject` in the SOC-only **Customer Support** group.
- Analysts write in the topic → the customer gets it from the bot as "SecureWatch SOC" (analyst names hidden).
- Customer keeps writing in the private chat → goes to the same topic. One open ticket per person.
- `/close` in the topic (or by the customer in private chat) → topic closed, customer told.
- Isolation: customers are never in the support group; the server maps topic → ticket → one customer.
  General topic, unknown topics and commands are never relayed.

Setup: Customer Support group with Topics ON → add the bot as admin (Manage topics) →
`/start` in the group to read its ID → `SUPPORT_CHAT_ID=-100...` in `.env` → `docker compose up -d --build`.
