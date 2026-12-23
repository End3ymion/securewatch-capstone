// SecureWatch customer Mini App — server (no dependencies, Node 20+)
//
// Customers (tenants) can:
//   - see ONLY their own company's alerts
//   - answer "not us" / "this was us" on an alert
//   - send a typed message to the SOC
//   - choose which severities are sent to their company's Telegram group
//   - choose their language (English / Khmer)
// Customers can never block, delete or change anything on their machines.
//
// Bot (long polling, no webhook needed):
//   /start  -> your Telegram ID, your customer and this chat's ID
//   /alert  -> sends a test alert for your customer (respects notification settings)
//
// For the capstone: alerts.json -> alerts pushed by Shuffle; answers -> Shuffle webhook;
// Shuffle reads GET /internal/notify-prefs before sending a customer message.

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

// ---------- config ----------
loadEnv(path.join(__dirname, ".env"));
const BOT_TOKEN = process.env.BOT_TOKEN;
const WEBAPP_URL = (process.env.WEBAPP_URL || "").replace(/\/+$/, "");
const MINIAPP_SHORT_NAME = process.env.MINIAPP_SHORT_NAME || "";
const SOC_CHAT_ID = process.env.SOC_CHAT_ID || "";
const SUPPORT_CHAT_ID = process.env.SUPPORT_CHAT_ID || "";
// SOC staff: read-only view of ALL customers in the Mini App (comma-separated Telegram user IDs)
const SOC_ADMINS = new Set((process.env.SOC_ADMIN_IDS || "").split(",").map((x) => x.trim()).filter(Boolean)); // "Customer Support" supergroup with Topics (tickets)
const SHUFFLE_WEBHOOK_URL = process.env.SHUFFLE_WEBHOOK_URL || "";
const GRAFANA_URL = process.env.GRAFANA_URL || "";
const INTERNAL_API_KEY = process.env.INTERNAL_API_KEY || "";   // for Shuffle -> /api/ingest, /internal/*
const SHOW_DEMO_ALERTS = (process.env.SHOW_DEMO_ALERTS || "true") !== "false"; // set false when real alerts flow
const MAX_INGESTED = 200; // newest real alerts kept per customer
const TEST_ALERT_CMD = (process.env.TEST_ALERT_CMD || "true") !== "false"; // /alert demo command; false in production
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const PORT = Number(process.env.PORT || 3000);
const INITDATA_MAX_AGE_SEC = 60 * 60;
const MESSAGE_MAX_LEN = 500;
const MESSAGE_LIMIT = { count: 5, windowMs: 10 * 60 * 1000 }; // 5 messages / 10 min / user

if (!BOT_TOKEN) { console.error("Missing BOT_TOKEN in .env"); process.exit(1); }

// tenants.json: { "ABC-Group": { "users": ["123"], "grafana": "http://.../?orgId=7" }, ... }
const TENANTS = readJson(fs.existsSync(path.join(__dirname, "tenants.json")) ? "tenants.json" : "tenants.example.json");
const USER_TENANT = new Map();
for (const [tenant, cfg] of Object.entries(TENANTS)) {
  for (const id of cfg.users || []) {
    if (USER_TENANT.has(String(id))) { console.warn(`⚠️  user ${id} is in two tenants — keeping ${USER_TENANT.get(String(id))}`); continue; }
    USER_TENANT.set(String(id), tenant);
  }
}
const ALERTS = readJson("alerts.json");

const ANSWERS = {
  not_us:  "NOT US — please investigate",
  was_us:  "This was us (expected)",
  contact: "Message to SOC",
};
const SEVERITIES = ["critical", "high", "medium", "low"];
const DEFAULT_NOTIFY = { critical: true, high: true, medium: true, low: false };

// ---------- saved state (survives restarts) ----------
// { responses: {alertId: {...}}, userPrefs: {userId: {lang}}, tenantPrefs: {tenant: {...}}, ingested: [alert, ...] }
const STATE_FILE = path.join(DATA_DIR, "state.json");
let state = { responses: {}, userPrefs: {}, tenantPrefs: {}, ingested: [], tickets: {}, nextTicket: 1 };
try { state = { ...state, ...JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) }; } catch { /* first run */ }
// one-time repair of alerts saved before the severity/"none" fix
function repairIngested() {
  let n = 0;
  for (const a of state.ingested || []) {
    const sev = pickSeverity({ severity: "", summary: a.summary, level: { critical: 13, high: 10, medium: 7, low: 0 }[a.severity] });
    if (sev !== a.severity) { a.severity = sev; n++; }
    for (const k of ["source", "machine", "reputation"]) if (!val(a[k]) && a[k] !== "-") { a[k] = "-"; n++; }
    if (a.caseId && !val(a.caseId)) { a.caseId = ""; n++; }
  }
  if (n) { saveState(); console.log(`🔧 repaired ${n} field(s) in saved alerts`); }
}
function saveState() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE + ".tmp", JSON.stringify(state, null, 2));
    fs.renameSync(STATE_FILE + ".tmp", STATE_FILE); // atomic replace
  } catch (e) { console.error("could not save state:", e.message); }
}

function notifyPrefs(tenant) {
  const p = state.tenantPrefs[tenant] || {};
  return { notify: { ...DEFAULT_NOTIFY, ...(p.notify || {}), critical: true }, updatedBy: p.updatedBy || null, updatedAt: p.updatedAt || null };
}

let BOT_USERNAME = "";

// ---------- security: verify Telegram initData ----------
// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
function verifyInitData(initData) {
  if (!initData) return { ok: false, reason: "no initData" };
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return { ok: false, reason: "no hash" };
  params.delete("hash");
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`).join("\n");
  const secretKey = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  const expected = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  if (!safeEqual(expected, hash)) return { ok: false, reason: "bad hash" };
  const authDate = Number(params.get("auth_date"));
  if (!authDate || Date.now() / 1000 - authDate > INITDATA_MAX_AGE_SEC) return { ok: false, reason: "initData expired" };
  let user;
  try { user = JSON.parse(params.get("user")); } catch { /* ignore */ }
  if (!user || !user.id) return { ok: false, reason: "no user" };
  return { ok: true, user, startParam: params.get("start_param") || "" };
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// each customer's own Grafana dashboard (tenants.json "grafana"), else the shared GRAFANA_URL
function dashboardUrl(tenant) {
  const u = String((TENANTS[tenant] || {}).grafana || GRAFANA_URL || "");
  return /^https?:\/\//.test(u) ? u : "";
}
function isSoc(userId) { return SOC_ADMINS.has(String(userId)); }
// the company a person acts for as a CUSTOMER (SOC accounts never act as a customer)
function customerTenantOf(userId) { return isSoc(userId) ? null : tenantOf(userId); }
function tenantOf(userId) { return USER_TENANT.get(String(userId)) || null; }
function displayName(u) { return u.username ? `${u.first_name || ""} (@${u.username})`.trim() : (u.first_name || String(u.id)); }
// demo alerts (alerts.json) + real alerts pushed by Shuffle (/api/ingest), newest real ones first
function allAlerts() { return [...state.ingested, ...(SHOW_DEMO_ALERTS ? ALERTS : [])]; }
function findAlert(id) { return allAlerts().find((a) => a.id === id) || null; }
function alertsFor(tenant) {
  return allAlerts().filter((a) => a.tenant === tenant).map((a) => ({ ...a, response: state.responses[a.id] || null }));
}

// plain text only: drop control characters (keep new lines), trim, limit length
function cleanText(s, max) {
  return String(s || "").replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, "").trim().slice(0, max);
}

// simple in-memory rate limit for SOC messages
const msgLog = new Map(); // userId -> [timestamps]
function rateLimited(userId) {
  const now = Date.now();
  const recent = (msgLog.get(userId) || []).filter((t) => now - t < MESSAGE_LIMIT.windowMs);
  if (recent.length >= MESSAGE_LIMIT.count) { msgLog.set(userId, recent); return true; }
  recent.push(now); msgLog.set(userId, recent);
  return false;
}

function makeLimiter(count, windowMs) {
  const log = new Map();
  return (key) => {
    const now = Date.now();
    const recent = (log.get(key) || []).filter((t) => now - t < windowMs);
    if (recent.length >= count) { log.set(key, recent); return true; }
    recent.push(now); log.set(key, recent); return false;
  };
}
const newTicketLimited = makeLimiter(3, 60 * 60 * 1000);   // 3 new tickets per hour per user
const relayLimited = makeLimiter(30, 10 * 60 * 1000);      // 30 ticket messages per 10 min per user

function socNotify(text) {
  if (!SOC_CHAT_ID) return;
  tg("sendMessage", { chat_id: SOC_CHAT_ID, text }).catch((e) => console.error("SOC notify failed:", e.message));
}
function shuffleNotify(payload) {
  if (!SHUFFLE_WEBHOOK_URL) return;
  fetch(SHUFFLE_WEBHOOK_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
    .catch((e) => console.error("Shuffle webhook failed:", e.message));
}

// ---------- customer actions ----------
function recordAnswer(user, tenant, alertId, answer, message) {
  if (!ANSWERS[answer]) return { ok: false, code: 400, error: "unknown answer" };
  const general = answer === "contact" && !alertId;
  const alert = general ? null : findAlert(alertId);
  // another tenant's alert answers exactly like a missing one: never reveal it exists
  if (!general && (!alert || alert.tenant !== tenant)) return { ok: false, code: 404, error: "alert not found" };

  let text = "";
  if (answer === "contact") {
    text = cleanText(message, MESSAGE_MAX_LEN);
    if (!text) return { ok: false, code: 400, error: "message is empty" };
    if (rateLimited(String(user.id))) return { ok: false, code: 429, error: "Too many messages. Please wait a few minutes." };
  } else if (state.responses[alertId]) {
    const r = state.responses[alertId];
    return { ok: false, code: 409, error: `already answered by ${r.by}` };
  }

  const record = { answer, by: displayName(user), at: new Date().toISOString() };
  if (answer !== "contact") { state.responses[alertId] = record; saveState(); }
  console.log(`[${answer.toUpperCase()}] ${tenant} ${alertId || "-"} by ${record.by} (${user.id})`);

  const icon = answer === "not_us" ? "🚨" : answer === "was_us" ? "✅" : "💬";
  socNotify(
    `${icon} Customer response\n` +
    `Customer: ${tenant}\n` +
    (alert ? `Alert: ${alert.wazuhId || alert.id}${alert.caseId ? ` (case #${alert.caseId})` : ""} — ${alert.title}\n` : "Alert: none (general message)\n") +
    `Answer: ${ANSWERS[answer]}\n` +
    (text ? `Message: ${text}\n` : "") +
    `By: ${record.by} [id ${user.id}]`
  );
  shuffleNotify({ type: "customer_response", tenant, alertId: alert ? alert.id : null, wazuhId: alert ? alert.wazuhId || null : null, caseId: alert ? alert.caseId : null,
    answer, message: text || null, telegramUserId: user.id, by: record.by, at: record.at });

  return { ok: true, response: answer === "contact" ? null : record };
}

function setNotifyPrefs(user, tenant, body) {
  const old = notifyPrefs(tenant).notify;
  const notify = { critical: true };
  for (const s of ["high", "medium", "low"]) {
    if (typeof body[s] !== "boolean") return { ok: false, code: 400, error: `"${s}" must be true or false` };
    notify[s] = body[s];
  }
  state.tenantPrefs[tenant] = { notify, updatedBy: displayName(user), updatedAt: new Date().toISOString() };
  saveState();
  const changes = ["high", "medium", "low"].filter((s) => old[s] !== notify[s]).map((s) => `${s}: ${notify[s] ? "ON" : "OFF"}`);
  console.log(`[SETTINGS] ${tenant} by ${displayName(user)}: ${changes.join(", ") || "no change"}`);
  if (changes.length) {
    socNotify(`⚙️ Notification settings changed\nCustomer: ${tenant}\n${changes.join("\n")}\nBy: ${displayName(user)} [id ${user.id}]`);
    shuffleNotify({ type: "notify_prefs", tenant, notify, by: displayName(user), at: state.tenantPrefs[tenant].updatedAt });
  }
  return { ok: true, prefs: notifyPrefs(tenant) };
}

// ---------- real alerts from Shuffle ----------
// Wazuh rule level -> severity shown to customers
function levelToSeverity(level) {
  const n = Number(level);
  if (n >= 13) return "critical";
  if (n >= 10) return "high";
  if (n >= 7) return "medium";
  return "low";
}
// Telegram startapp links only allow A-Z a-z 0-9 _ -  (so "1795932601.3237152" -> "1795932601_3237152")
function safeId(raw) { return String(raw || "").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64); }
function appLink(id) { return MINIAPP_SHORT_NAME && BOT_USERNAME ? `https://t.me/${BOT_USERNAME}/${MINIAPP_SHORT_NAME}?startapp=${id}` : null; }

// empty-looking values from Shuffle ("none", "null", or a $variable it could not fill) count as missing
function val(v) { return !v || /^(none|null|undefined|-)$/i.test(v) || /^\$[a-z_]/i.test(v) ? "" : v; }
// severity: the "severity" field, else the word at the start of the customer text ("🔴 CRITICAL - …"), else the Wazuh level
function pickSeverity(b) {
  const raw = String(b.severity || "").toLowerCase();
  const fromField = SEVERITIES.find((k) => raw.includes(k));
  if (fromField) return fromField;
  const head = String(b.summary || "").slice(0, 80);
  const fromText = SEVERITIES.find((k) => new RegExp(`\\b${k}\\b`, "i").test(head));
  return fromText || levelToSeverity(b.level);
}
function ingestAlert(b) {
  const tenant = cleanText(b.tenant || b.customer, 64);
  if (!TENANTS[tenant]) return { ok: false, code: 400, error: `unknown tenant "${tenant}"` };
  const wazuhId = cleanText(b.id, 64);
  const id = safeId(wazuhId);
  if (!id) return { ok: false, code: 400, error: "id is required" };
  const title = cleanText(b.title || b.description, 200);
  if (!title) return { ok: false, code: 400, error: "title is required" };

  const severity = pickSeverity(b);
  const status = ["contained", "investigating", "resolved", "no_action"].includes(b.status) ? b.status : "investigating";
  const firstSeen = val(cleanText(b.firstSeen || b.time, 40)) || new Date().toISOString();
  const alert = {
    id, wazuhId, tenant, severity, status, title,
    caseId: val(cleanText(b.caseId, 20)),
    summary: cleanText(b.summary, 500) || title,
    machine: val(cleanText(b.machine || b.agent, 80)) || "-",
    source: val(cleanText(b.source || b.srcip, 80)) || "-",
    reputation: val(cleanText(b.reputation, 80)) || "-",
    firstSeen,
    needsAnswer: b.needsAnswer !== false,
    rule: cleanText(b.rule, 20) || undefined,
    timeline: [{ time: "", at: firstSeen, text: "Detected by SecureWatch" }],
    receivedAt: new Date().toISOString(),
  };

  const i = state.ingested.findIndex((a) => a.id === id);
  if (i >= 0) {
    if (state.ingested[i].tenant !== tenant) return { ok: false, code: 409, error: "id already used by another tenant" };
    state.ingested[i] = { ...state.ingested[i], ...alert, receivedAt: state.ingested[i].receivedAt };
  } else {
    state.ingested.unshift(alert);
    // keep the newest MAX_INGESTED per tenant
    const per = {};
    state.ingested = state.ingested.filter((a) => (per[a.tenant] = (per[a.tenant] || 0) + 1) <= MAX_INGESTED);
  }
  saveState();
  console.log(`[INGEST] ${tenant} ${id} ${severity} — ${title}${i >= 0 ? " (updated)" : ""}`);
  return { ok: true, created: i < 0, id, severity, notify: notifyPrefs(tenant).notify[severity], link: appLink(id) };
}

// ---------- support tickets (like Discord "open a ticket") ----------
// Customer (private chat with the bot, or Mini App) -> new topic "#12 · ABC-Group · subject" in the
// SOC-only "Customer Support" group. Analysts write in the topic -> bot relays to that customer only.
// The customer is NEVER a member of the support group; the server decides every destination.
const pendingTicket = new Set(); // users who tapped "Create ticket" and must now type their problem

function openTicketOf(userId) {
  return Object.values(state.tickets).find((t) => t.status === "open" && String(t.userId) === String(userId)) || null;
}
function ticketByTopic(threadId) {
  return Object.values(state.tickets).find((t) => t.topicId === threadId) || null;
}

async function postToTopic(t, text) {
  return tg("sendMessage", { chat_id: SUPPORT_CHAT_ID, message_thread_id: t.topicId, text });
}

async function addCustomerMessage(t, user, text) {
  t.messages.push({ from: "customer", by: displayName(user), text, at: new Date().toISOString() });
  saveState();
  await postToTopic(t, `💬 ${displayName(user)}:\n${text}`);
}

async function createTicket(user, tenant, text, alert) {
  if (!SUPPORT_CHAT_ID) return { ok: false, code: 503, error: "tickets are not set up" };
  text = cleanText(text, MESSAGE_MAX_LEN);
  if (!text) return { ok: false, code: 400, error: "message is empty" };
  if (alert) text = `[About alert ${alert.wazuhId || alert.id}: ${alert.title}]\n${text}`;

  const existing = openTicketOf(user.id);
  if (existing) {                       // one open ticket per person: add to it
    if (relayLimited(String(user.id))) return { ok: false, code: 429, error: "Too many messages. Please wait a few minutes." };
    await addCustomerMessage(existing, user, text);
    return { ok: true, ticket: existing.id, existing: true };
  }
  if (newTicketLimited(String(user.id))) return { ok: false, code: 429, error: "Too many new tickets. Please wait a while." };

  const id = state.nextTicket++;
  const subject = cleanText(text.replace(/^\[About alert[^\]]*\]\n/, "").split("\n")[0], 60) || "Question";
  const topic = await tg("createForumTopic", { chat_id: SUPPORT_CHAT_ID, name: `#${id} · ${tenant} · ${subject}`.slice(0, 128) });
  const t = { id, tenant, userId: user.id, by: displayName(user), subject, topicId: topic.message_thread_id,
    status: "open", alertId: alert ? alert.id : null, createdAt: new Date().toISOString(), messages: [] };
  state.tickets[id] = t;
  saveState();
  console.log(`[TICKET] #${id} opened by ${t.by} (${tenant})`);
  await postToTopic(t, `🎫 Ticket #${id}\nCustomer: ${tenant}\nFrom: ${t.by} [id ${user.id}]\n\n` +
    "Write in this topic to answer the customer (they see it as \"SecureWatch SOC\").\n/close — close the ticket");
  await addCustomerMessage(t, user, text);
  shuffleNotify({ type: "ticket_opened", ticket: id, tenant, telegramUserId: user.id, by: t.by, subject, at: t.createdAt });
  return { ok: true, ticket: id, existing: false };
}

async function closeTicket(t, closedBy) {
  if (t.status !== "open") return;
  t.status = "closed"; t.closedAt = new Date().toISOString(); t.closedBy = closedBy;
  saveState();
  console.log(`[TICKET] #${t.id} closed by ${closedBy}`);
  await postToTopic(t, `🔒 Ticket #${t.id} closed by ${closedBy}.`).catch(() => {});
  await tg("closeForumTopic", { chat_id: SUPPORT_CHAT_ID, message_thread_id: t.topicId }).catch((e) => console.error(e.message));
  await tg("sendMessage", { chat_id: t.userId, text: `🔒 Ticket #${t.id} is closed. Send /ticket if you need help again.` }).catch(() => {});
  shuffleNotify({ type: "ticket_closed", ticket: t.id, tenant: t.tenant, by: closedBy, at: t.closedAt });
}

const ticketButton = () => ({ inline_keyboard: [[{ text: "🎫 Create ticket", callback_data: "new_ticket" }]] });

// a message inside the SOC-only support group
async function handleSupportMessage(m) {
  if (m.from && m.from.is_bot) return;
  const text = (m.text || "").trim();
  const t = m.is_topic_message ? ticketByTopic(m.message_thread_id) : null;
  if (!t) return;                                 // General topic / unknown topic: never relayed
  if (/^\/close(@\w+)?$/.test(text)) return closeTicket(t, `SOC (${displayName(m.from)})`);
  if (text.startsWith("/")) return;               // other commands are not sent to customers
  if (t.status !== "open") { await postToTopic(t, "⚠️ This ticket is closed — the customer did not get that message."); return; }

  try {
    if (m.text) await tg("sendMessage", { chat_id: t.userId, text: `🛡️ SecureWatch SOC · ticket #${t.id}\n${m.text}` });
    else {
      await tg("sendMessage", { chat_id: t.userId, text: `🛡️ SecureWatch SOC · ticket #${t.id}:` });
      await tg("copyMessage", { chat_id: t.userId, from_chat_id: SUPPORT_CHAT_ID, message_id: m.message_id });
    }
    t.messages.push({ from: "soc", by: displayName(m.from), text: m.text || "[file]", at: new Date().toISOString() });
    saveState();
  } catch (e) {
    const blocked = /blocked|deactivated|chat not found|Forbidden/i.test(e.message);
    console.error(`ticket #${t.id} delivery failed: ${e.message}`);
    await postToTopic(t, blocked
      ? `⚠️ Could not deliver to the customer: they blocked or deleted the bot (${e.message}).`
      : `⚠️ Could not deliver to the customer (${e.message}). Please send your message again.`).catch(() => {});
  }
}

// a private chat with a customer (not a command)
async function handlePrivateMessage(m) {
  const user = m.from;
  if (isSoc(user.id)) { await tg("sendMessage", { chat_id: m.chat.id, text: "You are a SOC account. Answer tickets in the Customer Support group." }); return; }
  const tenant = tenantOf(user.id);
  if (!tenant) { await tg("sendMessage", { chat_id: m.chat.id, text: "You are not linked to a customer yet. Send /start to see your ID." }); return; }
  const text = (m.text || m.caption || "").trim();

  if (pendingTicket.has(user.id)) {
    if (!text) { await tg("sendMessage", { chat_id: m.chat.id, text: "Please describe your problem in a text message." }); return; }
    pendingTicket.delete(user.id);
    const r = await createTicket(user, tenant, text, null);
    await tg("sendMessage", { chat_id: m.chat.id, text: r.ok
      ? `✅ Ticket #${r.ticket} opened. Our SOC team will reply here.\nJust write here to add more. /close to close it.`
      : `⚠️ ${r.error}` });
    return;
  }

  const open = openTicketOf(user.id);
  if (!open) {
    await tg("sendMessage", { chat_id: m.chat.id, text: "You have no open ticket. Need help from our SOC team?", reply_markup: ticketButton() });
    return;
  }
  if (open.tenant !== tenant) return;            // safety: never mix companies
  if (relayLimited(String(user.id))) { await tg("sendMessage", { chat_id: m.chat.id, text: "⚠️ Too many messages. Please wait a few minutes." }); return; }
  if (m.text) await addCustomerMessage(open, user, cleanText(m.text, MESSAGE_MAX_LEN));
  else {                                          // photo / file: copy it into the topic
    open.messages.push({ from: "customer", by: displayName(user), text: "[file]", at: new Date().toISOString() });
    saveState();
    await postToTopic(open, `💬 ${displayName(user)} sent a file:`);
    await tg("copyMessage", { chat_id: SUPPORT_CHAT_ID, message_thread_id: open.topicId, from_chat_id: m.chat.id, message_id: m.message_id });
  }
}

async function startTicketFlow(chatId, user) {
  if (isSoc(user.id)) { await tg("sendMessage", { chat_id: chatId, text: "You are a SOC account. Customer tickets are opened by customers." }); return; }
  if (!tenantOf(user.id)) { await tg("sendMessage", { chat_id: chatId, text: "You are not linked to a customer yet. Send /start to see your ID." }); return; }
  const open = openTicketOf(user.id);
  if (open) { await tg("sendMessage", { chat_id: chatId, text: `You already have ticket #${open.id} open. Just write here to add to it, or /close it.` }); return; }
  pendingTicket.add(user.id);
  await tg("sendMessage", { chat_id: chatId, text: "🎫 Describe your problem in one message (what happened, which machine, when)." });
}

async function handleCallback(q) {
  const chatId = q.message ? q.message.chat.id : q.from.id;
  await tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
  if (q.data === "new_ticket") {
    if (q.message && q.message.chat.type !== "private") {
      await tg("sendMessage", { chat_id: q.from.id, text: "Let's open a ticket here (private)." }).catch(() => {});
      return startTicketFlow(q.from.id, q.from).catch(() => {});
    }
    return startTicketFlow(chatId, q.from);
  }
}

// ---------- Telegram Bot API ----------
async function tg(method, body) {
  let res;
  // retry network errors (no answer from Telegram) up to 2 more times; Telegram's own errors are not retried
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}),
      });
      break;
    } catch (e) {
      if (attempt >= 2 || method === "getUpdates") throw new Error(`network error (${e.cause?.code || e.message})`);
      await new Promise(r => setTimeout(r, 1000 * (attempt + 1) * 2));
    }
  }
  const data = await res.json();
  if (!data.ok) throw new Error(`${method} failed: ${data.description}`);
  return data.result;
}

function openAppButton(alertId, isPrivate) {
  if (MINIAPP_SHORT_NAME && BOT_USERNAME) return { text: "View details", url: `https://t.me/${BOT_USERNAME}/${MINIAPP_SHORT_NAME}?startapp=${alertId}` };
  if (WEBAPP_URL && isPrivate) return { text: "View details", web_app: { url: `${WEBAPP_URL}/?alert=${alertId}` } };
  return null;
}

const SEV = { critical: "🔴 CRITICAL", high: "🟠 HIGH", medium: "🟡 MEDIUM", low: "⚪ LOW" };
function customerMessage(a) {
  return (
    `${SEV[a.severity]} · ${a.tenant}\n\n${a.title}\n\n` +
    `Machine: ${a.machine}\n` + (a.source !== "-" ? `From: ${a.source}\n` : "") + `Time: ${a.firstSeen}\n\n` +
    (a.status === "contained" ? "✅ Our SOC has already contained this. " : "") +
    (a.needsAnswer ? "Please tell us if this was you." : "")
  ).trim();
}

async function handleUpdate(u) {
  if (u.callback_query) return handleCallback(u.callback_query);
  const m = u.message;
  if (!m || !m.from) return;
  const chatId = m.chat.id;
  const isPrivate = m.chat.type === "private";
  const text = (m.text || "").trim().replace(/@\w+/, "");

  // the SOC-only support group: only /start (to read the chat ID) and ticket topics
  if (SUPPORT_CHAT_ID && String(chatId) === String(SUPPORT_CHAT_ID) && !text.startsWith("/start")) return handleSupportMessage(m);

  if (text === "/start ticket" && isPrivate) return startTicketFlow(chatId, m.from);

  if (SUPPORT_CHAT_ID && /^\/ticket\b/.test(text)) {
    if (!isPrivate) {
      const kb = BOT_USERNAME ? { inline_keyboard: [[{ text: "🎫 Open a private ticket", url: `https://t.me/${BOT_USERNAME}?start=ticket` }]] } : undefined;
      await tg("sendMessage", { chat_id: chatId, text: "Tickets are private. Tap below to open one with me.", reply_markup: kb });
      return;
    }
    const rest = text.replace(/^\/ticket\s*/, "");
    if (!rest) return startTicketFlow(chatId, m.from);
    const tenant = customerTenantOf(m.from.id);
    if (!tenant) { await tg("sendMessage", { chat_id: chatId, text: isSoc(m.from.id) ? "You are a SOC account. Customer tickets are opened by customers." : "You are not linked to a customer yet. Send /start to see your ID." }); return; }
    const r = await createTicket(m.from, tenant, rest, null);
    await tg("sendMessage", { chat_id: chatId, text: r.ok ? `✅ Ticket #${r.ticket} ${r.existing ? "updated" : "opened"}. Our SOC team will reply here.` : `⚠️ ${r.error}` });
    return;
  }
  if (SUPPORT_CHAT_ID && isPrivate && text === "/close") {
    const t = openTicketOf(m.from.id);
    if (!t) { await tg("sendMessage", { chat_id: chatId, text: "You have no open ticket." }); return; }
    return closeTicket(t, `customer (${displayName(m.from)})`);
  }
  if (SUPPORT_CHAT_ID && isPrivate && !text.startsWith("/")) return handlePrivateMessage(m);
  if (!m.text) return;

  if (text.startsWith("/start")) {
    const tenant = customerTenantOf(m.from.id);
    const kb = [];
    if (MINIAPP_SHORT_NAME && BOT_USERNAME) kb.push([{ text: "Open SecureWatch", url: `https://t.me/${BOT_USERNAME}/${MINIAPP_SHORT_NAME}` }]);
    else if (WEBAPP_URL && isPrivate) kb.push([{ text: "Open SecureWatch", web_app: { url: WEBAPP_URL } }]);
    if (SUPPORT_CHAT_ID && tenant) kb.push([{ text: "🎫 Create ticket", callback_data: "new_ticket" }]);
    await tg("sendMessage", {
      chat_id: chatId,
      text: [`Hi ${m.from.first_name}!`, `Your Telegram ID: ${m.from.id}`,
        isSoc(m.from.id) ? "Your role: SOC (read-only view of all customers)" : `Your customer: ${tenant || "❌ none yet (add your ID to tenants.json)"}`, `This chat ID: ${chatId}`, "",
        ...(TEST_ALERT_CMD ? ["/alert — send a test alert for your customer"] : []), ...(SUPPORT_CHAT_ID ? ["/ticket — get help from our SOC team"] : [])].join("\n"),
      reply_markup: kb.length ? { inline_keyboard: kb } : undefined,
    });
    return;
  }

  if (text.startsWith("/alert") && TEST_ALERT_CMD) {
    const tenant = customerTenantOf(m.from.id);
    if (!tenant) { await tg("sendMessage", { chat_id: chatId, text: "You are not linked to a customer yet. Send /start to see your ID." }); return; }
    const a = ALERTS.find((x) => x.tenant === tenant && x.needsAnswer) || ALERTS.find((x) => x.tenant === tenant);
    // same check Shuffle will do before sending a real alert
    if (!notifyPrefs(tenant).notify[a.severity]) {
      await tg("sendMessage", { chat_id: chatId, text: `🔕 ${a.severity.toUpperCase()} alerts are turned off for ${tenant}. (Change it in SecureWatch → Settings.)` });
      return;
    }
    const btn = openAppButton(a.id, isPrivate);
    await tg("sendMessage", {
      chat_id: chatId,
      text: customerMessage(a) + (btn ? "" : "\n\n(Mini App button hidden: set MINIAPP_SHORT_NAME, or use a private chat with WEBAPP_URL)"),
      reply_markup: btn ? { inline_keyboard: [[btn]] } : undefined,
    });
  }
}

async function pollLoop() {
  let offset = 0;
  console.log("🤖 Bot polling started");
  for (;;) {
    try {
      const updates = await tg("getUpdates", { offset, timeout: 30, allowed_updates: ["message", "callback_query"] });
      for (const u of updates) { offset = u.update_id + 1; handleUpdate(u).catch((e) => console.error("update error:", e.message)); }
    } catch (e) {
      if (String(e.message).includes("webhook")) {
        console.error("This bot has a webhook set; polling cannot run. Use a TEST bot, or call deleteWebhook.");
        process.exit(1);
      }
      if (String(e.message).includes("Conflict")) console.error("Another copy of this bot is running (laptop + server?). Stop one of them.");
      else console.error("polling error:", e.message);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

// ---------- HTTP server ----------
function sendJson(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}
function readBody(req, limit = 10_000) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => { data += c; if (data.length > limit) { reject(new Error("too large")); req.destroy(); } });
    req.on("end", () => resolve(data));
  });
}
async function readJsonBody(req, res, limit) {
  try { return JSON.parse((await readBody(req, limit)) || "{}"); } catch { sendJson(res, 400, { error: "bad JSON" }); return null; }
}

function authenticate(req, res) {
  const auth = req.headers["authorization"] || "";
  const v = verifyInitData(auth.startsWith("tma ") ? auth.slice(4) : "");
  if (!v.ok) { sendJson(res, 401, { error: `unauthorized: ${v.reason}` }); return null; }
  if (isSoc(v.user.id)) {
    // SOC: pick the company from the X-Tenant header, else from the alert the link points to, else the first one
    const asked = String(req.headers["x-tenant"] || "");
    const fromLink = v.startParam ? (findAlert(v.startParam) || {}).tenant : null;
    const tenant = TENANTS[asked] ? asked : (fromLink && TENANTS[fromLink] ? fromLink : Object.keys(TENANTS)[0]);
    return { user: v.user, tenant, role: "soc", startParam: v.startParam };
  }
  const tenant = tenantOf(v.user.id);
  if (!tenant) { sendJson(res, 403, { error: "not_linked", userId: v.user.id }); return null; }
  return { user: v.user, tenant, role: "customer", startParam: v.startParam };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    // ----- customer API (Telegram initData) -----
    if (req.method === "GET" && url.pathname === "/api/me") {
      const a = authenticate(req, res); if (!a) return;
      const saved = (state.userPrefs[a.user.id] || {}).lang;
      const lang = saved || (String(a.user.language_code || "").startsWith("km") ? "km" : "en");
      return sendJson(res, 200, { name: a.user.first_name || "", tenant: a.tenant, startParam: a.startParam,
        role: a.role, tenants: a.role === "soc" ? Object.keys(TENANTS) : [a.tenant],
        grafanaUrl: dashboardUrl(a.tenant), lang, prefs: notifyPrefs(a.tenant) });
    }
    if (req.method === "GET" && url.pathname === "/api/alerts") {
      const a = authenticate(req, res); if (!a) return;
      return sendJson(res, 200, alertsFor(a.tenant));
    }
    if (req.method === "POST" && url.pathname === "/api/respond") {
      const a = authenticate(req, res); if (!a) return;
      if (a.role === "soc") return sendJson(res, 403, { error: "SOC view is read-only. Only the customer can answer or open a ticket." });
      const body = await readJsonBody(req, res); if (!body) return;
      if (body.answer === "contact" && SUPPORT_CHAT_ID) {     // "Message SOC" opens / adds to a ticket
        const alertId = String(body.alertId || "");
        const alert = alertId ? findAlert(alertId) : null;
        if (alertId && (!alert || alert.tenant !== a.tenant)) return sendJson(res, 404, { error: "alert not found" });
        const r = await createTicket(a.user, a.tenant, body.message, alert);
        return r.ok ? sendJson(res, 200, { ok: true, response: null, ticket: r.ticket }) : sendJson(res, r.code, { error: r.error });
      }
      const r = recordAnswer(a.user, a.tenant, String(body.alertId || ""), String(body.answer || ""), body.message);
      return r.ok ? sendJson(res, 200, { ok: true, response: r.response }) : sendJson(res, r.code, { error: r.error });
    }
    if (req.method === "POST" && url.pathname === "/api/lang") {
      const a = authenticate(req, res); if (!a) return;
      const body = await readJsonBody(req, res); if (!body) return;
      if (!["en", "km"].includes(body.lang)) return sendJson(res, 400, { error: "lang must be en or km" });
      state.userPrefs[a.user.id] = { ...(state.userPrefs[a.user.id] || {}), lang: body.lang };
      saveState();
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/notify-prefs") {
      const a = authenticate(req, res); if (!a) return;
      if (a.role === "soc") return sendJson(res, 403, { error: "SOC view is read-only. Each customer chooses its own notifications." });
      const body = await readJsonBody(req, res); if (!body) return;
      const r = setNotifyPrefs(a.user, a.tenant, body);
      return r.ok ? sendJson(res, 200, r.prefs) : sendJson(res, r.code, { error: r.error });
    }

    // ----- internal API for Shuffle (shared secret, never exposed to customers) -----
    if (req.method === "POST" && url.pathname === "/api/ingest") {
      if (!INTERNAL_API_KEY || !safeEqual(req.headers["x-internal-key"] || "", INTERNAL_API_KEY)) return sendJson(res, 404, { error: "not found" });
      const body = await readJsonBody(req, res, 64_000); if (!body) return;
      const r = ingestAlert(body);
      return r.ok ? sendJson(res, r.created ? 201 : 200, r) : sendJson(res, r.code, { error: r.error });
    }
    if (req.method === "GET" && url.pathname === "/internal/notify-prefs") {
      if (!INTERNAL_API_KEY || !safeEqual(req.headers["x-internal-key"] || "", INTERNAL_API_KEY)) return sendJson(res, 404, { error: "not found" });
      const tenant = url.searchParams.get("tenant") || "";
      if (!TENANTS[tenant]) return sendJson(res, 404, { error: "unknown tenant" });
      return sendJson(res, 200, notifyPrefs(tenant));
    }

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
      return fs.createReadStream(path.join(__dirname, "public", "index.html")).pipe(res);
    }
    sendJson(res, 404, { error: "not found" });
  } catch (e) {
    console.error(e);
    sendJson(res, 500, { error: "server error" });
  }
});

// ---------- helpers ----------
function readJson(file) { return JSON.parse(fs.readFileSync(path.join(__dirname, file), "utf8")); }
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

module.exports = { verifyInitData, recordAnswer, setNotifyPrefs, notifyPrefs, alertsFor, tenantOf, server, cleanText, ingestAlert, safeId, levelToSeverity, dashboardUrl, isSoc, handleUpdate, createTicket, getState: () => state };

if (require.main === module) {
  tg("getMe").then((me) => {
    BOT_USERNAME = me.username;
    console.log(`🤖 Bot: @${me.username}`);
    if (MINIAPP_SHORT_NAME) console.log(`🔗 Mini App link: https://t.me/${me.username}/${MINIAPP_SHORT_NAME}`);
  }).catch((e) => console.error("getMe failed (check BOT_TOKEN):", e.message));
  repairIngested();
  server.listen(PORT, () => {
    console.log(`🌐 Mini App server on http://localhost:${PORT}`);
    console.log(`👥 Tenants: ${Object.keys(TENANTS).join(", ")} (${USER_TENANT.size} users linked, ${SOC_ADMINS.size} SOC accounts)`);
    console.log(`💾 Saved data: ${STATE_FILE}`);
    if (!SOC_CHAT_ID) console.log("ℹ️  SOC_CHAT_ID not set — customer answers are only logged here");
    console.log(SUPPORT_CHAT_ID ? `🎫 Tickets on (support group ${SUPPORT_CHAT_ID})` : "ℹ️  SUPPORT_CHAT_ID not set — tickets are off");
  });
  pollLoop();
}
