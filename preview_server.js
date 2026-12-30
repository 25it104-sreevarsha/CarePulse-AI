/**
 * Zero-dependency Node.js live preview server for CarePulse AI Healthcare Chatbot.
 * Serves the exact same templates/, static/, and intent.json as the Python Flask app
 * with identical API contracts, scrypt password hashing, session cookies, and NLP scoring.
 */
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 3100);
const BASE_DIR = __dirname;
const INTENT_PATH = path.join(BASE_DIR, "intent.json");
const DATA_PATH = path.join(BASE_DIR, "preview_data.json");
const TEMPLATES_DIR = path.join(BASE_DIR, "templates");
const STATIC_DIR = path.join(BASE_DIR, "static");

const STOPWORDS = new Set([
  "a", "an", "the", "is", "am", "are", "was", "were", "be", "been",
  "to", "of", "in", "on", "at", "for", "with", "by", "from", "as",
  "that", "this", "it", "my", "me", "i", "we", "you", "your", "our",
  "and", "or", "but", "very", "really", "just", "some", "having", "have",
  "has", "had", "do", "does", "did", "can", "could", "would", "should",
]);

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Load healthcare knowledge base
const kb = JSON.parse(fs.readFileSync(INTENT_PATH, "utf8"));
const intents = kb.intents || [];
const doctors = kb.doctors || [];
const emergencyKeywords = (kb.emergency_keywords || []).map((k) => k.toLowerCase());
const synonyms = Object.fromEntries(
  Object.entries(kb.synonyms || {}).map(([k, v]) => [k.toLowerCase(), v.toLowerCase()])
);
const symptomsCatalog = kb.symptoms_catalog || [];

// Security helpers
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, expected] = String(stored || "").split(":");
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expBuf = Buffer.from(expected, "hex");
  return actual.length === expBuf.length && crypto.timingSafeEqual(actual, expBuf);
}

// Persistent JSON store (preview mode)
function loadStore() {
  if (fs.existsSync(DATA_PATH)) {
    try {
      return JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
    } catch {
      // fall through to seed
    }
  }
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const seed = {
    users: [
      {
        id: "usr-demo",
        full_name: "Alex Rivera",
        email: "demo@carepulse.health",
        password_hash: hashPassword("CarePulse@123"),
        phone: "9876543210",
        role: "patient",
        created_at: now,
      },
    ],
    chat_messages: [
      { session_id: "seed-1", user_id: "usr-demo", sender: "user", message: "I have a fever and headache since yesterday", intent: "", category: "", triage: "info", confidence: 0, symptoms: [], specialty: "", created_at: now },
      { session_id: "seed-1", user_id: "usr-demo", sender: "bot", message: "Rest, hydrate, and monitor temperature.", intent: "fever_flu", category: "Symptoms", triage: "urgent", confidence: 0.89, symptoms: [{ name: "Fever", specialty: "General Physician", severity: "moderate" }, { name: "Headache", specialty: "Neurologist", severity: "low" }], specialty: "General Physician", created_at: now },
      { session_id: "seed-2", user_id: "usr-demo", sender: "user", message: "Tips for managing diabetes diet", intent: "", category: "", triage: "info", confidence: 0, symptoms: [], specialty: "", created_at: now },
      { session_id: "seed-2", user_id: "usr-demo", sender: "bot", message: "Focus on high-fiber low-glycemic foods.", intent: "diabetes_care", category: "Chronic Care", triage: "routine", confidence: 0.91, symptoms: [{ name: "High Blood Sugar", specialty: "Endocrinologist", severity: "moderate" }], specialty: "Endocrinologist", created_at: now },
      { session_id: "seed-3", user_id: "usr-demo", sender: "user", message: "First aid for minor burns", intent: "", category: "", triage: "info", confidence: 0, symptoms: [], specialty: "", created_at: now },
      { session_id: "seed-3", user_id: "usr-demo", sender: "bot", message: "Cool under running water for 10-20 min.", intent: "first_aid_burns_cuts", category: "First Aid", triage: "urgent", confidence: 0.94, symptoms: [{ name: "Burn / Cut", specialty: "General Physician", severity: "moderate" }], specialty: "General Physician", created_at: now },
      { session_id: "seed-4", user_id: "usr-demo", sender: "user", message: "I have a skin rash and itching", intent: "", category: "", triage: "info", confidence: 0, symptoms: [], specialty: "", created_at: now },
      { session_id: "seed-4", user_id: "usr-demo", sender: "bot", message: "Wash gently and apply a cool compress.", intent: "skin_allergy", category: "Symptoms", triage: "routine", confidence: 0.88, symptoms: [{ name: "Skin Rash", specialty: "Dermatologist", severity: "low" }], specialty: "Dermatologist", created_at: now },
    ],
    appointments: [
      {
        id: "APT-1001",
        user_id: "usr-demo",
        patient_name: "Alex Rivera",
        patient_email: "demo@carepulse.health",
        patient_phone: "9876543210",
        doctor_id: "doc-1",
        doctor_name: "Dr. Ananya Rao",
        specialty: "General Physician",
        appt_date: today,
        appt_time: "04:30 PM",
        reason: "Follow-up on viral fever and fatigue",
        status: "Confirmed",
        created_at: now,
      },
    ],
  };
  fs.writeFileSync(DATA_PATH, JSON.stringify(seed, null, 2));
  return seed;
}

const store = loadStore();
function saveStore() {
  fs.writeFileSync(DATA_PATH, JSON.stringify(store, null, 2));
}

// In-memory sessions mapped by HTTP-only cookie
const sessions = new Map();

function parseCookies(header) {
  const map = {};
  if (!header) return map;
  header.split(";").forEach((part) => {
    const idx = part.indexOf("=");
    if (idx > 0) {
      map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  });
  return map;
}

function getSession(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  let sid = cookies.carepulse_sid;
  if (!sid || !sessions.has(sid)) {
    sid = `sess-${crypto.randomBytes(8).toString("hex")}`;
    sessions.set(sid, { chat_sid: sid, user: null });
    res.setHeader("Set-Cookie", `carepulse_sid=${sid}; HttpOnly; SameSite=Lax; Path=/`);
  }
  return sessions.get(sid);
}

// NLP Engine (mirrors healthcare_engine.py)
function clean(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stem(token) {
  if (token.length <= 3) return token;
  for (const suffix of ["ing", "ies", "ied", "ness", "ment", "tion", "ed", "es", "s"]) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 3) {
      return suffix === "ies" ? `${token.slice(0, -3)}y` : token.slice(0, -suffix.length);
    }
  }
  return token;
}

function normalize(text) {
  let cleaned = clean(text);
  for (const [src, dst] of Object.entries(synonyms)) {
    if (src.includes(" ") && cleaned.includes(src)) {
      cleaned = cleaned.replaceAll(src, dst);
    }
  }
  const tokens = [];
  for (const tok of cleaned.split(" ").filter(Boolean)) {
    if (synonyms[tok]) {
      tokens.push(...synonyms[tok].split(" "));
    } else {
      tokens.push(tok);
    }
  }
  let meaningful = tokens.filter((t) => !STOPWORDS.has(t)).map(stem);
  if (!meaningful.length) meaningful = tokens.map(stem);
  const bigrams = new Set();
  for (let i = 0; i < tokens.length - 1; i++) bigrams.add(`${tokens[i]}_${tokens[i + 1]}`);
  return { cleaned, tokens: meaningful, bigrams };
}

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

function tokenSim(a, b) {
  if (a === b) return 1.0;
  if (a.length >= 4 && b.length >= 4) {
    const ratio = 1 - levenshtein(a, b) / Math.max(a.length, b.length);
    if (ratio >= 0.78) return ratio * 0.9;
  }
  return 0.0;
}

// Build IDF table
const df = new Map();
const intentVectors = intents.map((intent) => {
  const patData = (intent.patterns || []).map((pat) => {
    const n = normalize(pat);
    return { raw: clean(pat), tokens: new Set(n.tokens), bigrams: n.bigrams };
  });
  const seen = new Set();
  patData.forEach((p) => p.tokens.forEach((t) => seen.add(t)));
  seen.forEach((t) => df.set(t, (df.get(t) || 0) + 1));
  return { intent, patData };
});
const idf = new Map();
df.forEach((count, term) => {
  idf.set(term, Math.log((1 + intents.length) / (1 + count)) + 1.0);
});

function extractSymptoms(text) {
  const cleaned = clean(text);
  const found = [];
  const seen = new Set();
  for (const item of symptomsCatalog) {
    if (seen.has(item.name)) continue;
    for (const kw of item.keywords || []) {
      const re = new RegExp(`\\b${kw.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
      if (re.test(cleaned)) {
        found.push({ name: item.name, specialty: item.specialty || "General Physician", severity: item.severity || "low" });
        seen.add(item.name);
        break;
      }
    }
  }
  return found;
}

function respondChat(message) {
  const { cleaned, tokens, bigrams } = normalize(message);
  if (!cleaned) {
    return {
      reply: "Please enter a health question or describe your symptoms so I can assist you.",
      intent: "empty",
      category: "General",
      triage: "info",
      confidence: 0,
      is_emergency: false,
      symptoms: [],
      recommended_specialty: "General Physician",
      follow_ups: ["I have a fever and headache", "First aid for burns", "Show available doctors"],
      action: null,
    };
  }
  const symptoms = extractSymptoms(message);
  const isEmergency =
    emergencyKeywords.some((kw) => cleaned.includes(kw)) ||
    symptoms.some((s) => s.severity === "emergency");
  const userSet = new Set(tokens);

  let bestIntent = null;
  let bestScore = 0;

  for (const { intent, patData } of intentVectors) {
    if (isEmergency && intent.triage !== "emergency") continue;
    let intentBest = 0;
    for (const p of patData) {
      if (cleaned === p.raw) {
        intentBest = 1.0;
        break;
      }
      if (p.raw.length >= 4 && new RegExp(`\\b${p.raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(cleaned)) {
        intentBest = Math.max(intentBest, 0.92);
      }
      if (!p.tokens.size) continue;
      let hit = 0;
      let total = 0;
      p.tokens.forEach((pt) => {
        const w = idf.get(pt) || 1.0;
        total += w;
        let m = 0;
        userSet.forEach((ut) => {
          m = Math.max(m, tokenSim(pt, ut));
        });
        hit += w * m;
      });
      let userW = 0;
      userSet.forEach((ut) => {
        userW += idf.get(ut) || 1.0;
      });
      const recall = total ? hit / total : 0;
      const precision = userW ? hit / userW : 0;
      const f1 = recall + precision > 0 ? (2 * recall * precision) / (recall + precision) : 0;
      let bonus = 0;
      p.bigrams.forEach((b) => {
        if (bigrams.has(b)) bonus = 0.12;
      });
      const score = Math.min(0.99, 0.55 * recall + 0.45 * f1 + bonus);
      if (score > intentBest) intentBest = score;
    }
    if (intentBest > bestScore) {
      bestScore = intentBest;
      bestIntent = intent;
    }
  }

  if (bestIntent && (bestScore >= 0.34 || isEmergency)) {
    const responses = bestIntent.responses || ["I'm here to help."];
    const reply = responses[Math.floor(Math.random() * responses.length)];
    const specialty =
      symptoms.length && !["appointment_booking", "find_doctors"].includes(bestIntent.tag)
        ? symptoms[0].specialty
        : bestIntent.specialty || "General Physician";
    return {
      reply,
      intent: bestIntent.tag,
      category: bestIntent.category || "General",
      triage: isEmergency ? "emergency" : bestIntent.triage || "info",
      confidence: Number(Math.max(bestScore, isEmergency ? 0.93 : bestScore).toFixed(2)),
      is_emergency: isEmergency,
      symptoms,
      recommended_specialty: specialty,
      follow_ups: bestIntent.follow_ups || [],
      action: bestIntent.action || null,
    };
  }

  if (symptoms.length) {
    const names = symptoms.map((s) => s.name).join(", ");
    const spec = symptoms[0].specialty;
    const triage = symptoms.some((s) => s.severity === "moderate") ? "urgent" : "routine";
    return {
      reply: `I noted these symptom(s): **${names}**. Consulting a **${spec}** is recommended as a next step. Meanwhile, stay hydrated, rest, and monitor for worsening signs such as high fever, severe pain, or shortness of breath.`,
      intent: "symptom_triage",
      category: "Symptoms",
      triage,
      confidence: 0.62,
      is_emergency: false,
      symptoms,
      recommended_specialty: spec,
      follow_ups: [`Book a ${spec}`, "Clinic hours and location", "First aid basics"],
      action: { label: "Browse Specialists", href: "/appointments" },
    };
  }

  return {
    reply: "I'm not completely sure about that yet. Could you describe your **main symptoms**, or pick a topic like *fever, cough, headache, stomach pain, skin rash, diabetes, first aid,* or *booking an appointment*?",
    intent: "fallback",
    category: "General",
    triage: "info",
    confidence: Number(bestScore.toFixed(2)),
    is_emergency: false,
    symptoms: [],
    recommended_specialty: "General Physician",
    follow_ups: ["I have a fever and headache", "First aid for burns", "Show available doctors"],
    action: null,
  };
}

// Lightweight Jinja-compatible template renderer for single-source-of-truth templates
const baseTemplate = fs.readFileSync(path.join(TEMPLATES_DIR, "base.html"), "utf8");
function renderTemplate(fileName, page) {
  const child = fs.readFileSync(path.join(TEMPLATES_DIR, fileName), "utf8");
  const titleMatch = child.match(/\{%\s*block title\s*%\}([\s\S]*?)\{%\s*endblock\s*%\}/);
  const contentMatch = child.match(/\{%\s*block content\s*%\}([\s\S]*?)\{%\s*endblock\s*%\}/);
  let html = baseTemplate
    .replace(/\{%\s*block title\s*%\}[\s\S]*?\{%\s*endblock\s*%\}/, titleMatch ? titleMatch[1] : "CarePulse AI")
    .replace(/\{%\s*block content\s*%\}[\s\S]*?\{%\s*endblock\s*%\}/, contentMatch ? contentMatch[1] : "")
    .replaceAll("{{ page }}", page);

  html = html.replace(/\{\{\s*'active'\s+if\s+page\s*==\s*'([^']+)'\s+else\s+''\s*\}\}/g, (_, p) =>
    p === page ? "active" : ""
  );
  return html;
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
  });
}

const MIME = {
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
};

const PAGE_ROUTES = {
  "/": ["index.html", "home"],
  "/chat": ["chat.html", "chat"],
  "/dataloader": ["chat.html", "chat"],
  "/appointments": ["appointments.html", "appointments"],
  "/dashboard": ["dashboard.html", "dashboard"],
  "/faq": ["faq.html", "faq"],
  "/login": ["login.html", "login"],
  "/register": ["register.html", "register"],
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathname = url.pathname;
  const sess = getSession(req, res);

  // Static files
  if (pathname.startsWith("/static/")) {
    const safeRel = path.normalize(pathname.replace(/^\/static\//, "")).replace(/^(\.\.(\/|\\|$))+/, "");
    const filePath = path.join(STATIC_DIR, safeRel);
    if (filePath.startsWith(STATIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "X-Content-Type-Options": "nosniff" });
      fs.createReadStream(filePath).pipe(res);
      return;
    }
    res.writeHead(404);
    res.end("Not Found");
    return;
  }

  // Page routes
  if (req.method === "GET" && PAGE_ROUTES[pathname]) {
    const [tpl, page] = PAGE_ROUTES[pathname];
    const html = renderTemplate(tpl, page);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff" });
    res.end(html);
    return;
  }

  // API Routes
  if (pathname === "/api/health" && req.method === "GET") {
    return sendJson(res, 200, { status: "ok", mode: "node-preview", intents: intents.length });
  }

  if (pathname === "/api/me" && req.method === "GET") {
    return sendJson(res, 200, { user: sess.user || null });
  }

  if (pathname === "/api/register" && req.method === "POST") {
    const body = await readJsonBody(req);
    const full_name = String(body.full_name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const phone = String(body.phone || "").trim();
    if (full_name.length < 2) return sendJson(res, 400, { error: "Please enter your full name." });
    if (!EMAIL_RE.test(email)) return sendJson(res, 400, { error: "Please enter a valid email address." });
    if (password.length < 8) return sendJson(res, 400, { error: "Password must be at least 8 characters." });
    if (store.users.some((u) => u.email === email)) {
      return sendJson(res, 409, { error: "An account with this email already exists." });
    }
    const user = {
      id: `usr-${crypto.randomBytes(4).toString("hex")}`,
      full_name,
      email,
      password_hash: hashPassword(password),
      phone,
      role: "patient",
      created_at: new Date().toISOString(),
    };
    store.users.push(user);
    saveStore();
    const pub = { id: user.id, full_name, email, phone };
    sess.user = pub;
    return sendJson(res, 201, { user: pub, message: "Account created successfully." });
  }

  if (pathname === "/api/login" && req.method === "POST") {
    const body = await readJsonBody(req);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const user = store.users.find((u) => u.email === email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return sendJson(res, 401, { error: "Invalid email or password." });
    }
    const pub = { id: user.id, full_name: user.full_name, email: user.email, phone: user.phone };
    sess.user = pub;
    return sendJson(res, 200, { user: pub, message: "Signed in successfully." });
  }

  if (pathname === "/api/logout" && req.method === "POST") {
    sess.user = null;
    return sendJson(res, 200, { message: "Signed out." });
  }

  if (pathname === "/api/chat" && req.method === "POST") {
    const body = await readJsonBody(req);
    const message = String(body.message || "").trim();
    if (!message) return sendJson(res, 400, { error: "Message cannot be empty." });
    if (message.length > 1000) return sendJson(res, 400, { error: "Message is too long." });

    const now = new Date().toISOString();
    const uid = sess.user ? sess.user.id : null;
    store.chat_messages.push({
      session_id: sess.chat_sid,
      user_id: uid,
      sender: "user",
      message,
      intent: "",
      category: "",
      triage: "info",
      confidence: 0,
      symptoms: [],
      specialty: "",
      created_at: now,
    });
    const result = respondChat(message);
    store.chat_messages.push({
      session_id: sess.chat_sid,
      user_id: uid,
      sender: "bot",
      message: result.reply,
      intent: result.intent,
      category: result.category,
      triage: result.triage,
      confidence: result.confidence,
      symptoms: result.symptoms,
      specialty: result.recommended_specialty,
      created_at: new Date().toISOString(),
    });
    saveStore();
    return sendJson(res, 200, result);
  }

  if (pathname === "/api/history" && req.method === "GET") {
    const msgs = store.chat_messages.filter((m) => m.session_id === sess.chat_sid);
    return sendJson(res, 200, { session_id: sess.chat_sid, messages: msgs });
  }

  if (pathname === "/api/history" && req.method === "DELETE") {
    store.chat_messages = store.chat_messages.filter((m) => m.session_id !== sess.chat_sid);
    saveStore();
    return sendJson(res, 200, { message: "Chat history cleared." });
  }

  if (pathname === "/api/doctors" && req.method === "GET") {
    const spec = (url.searchParams.get("specialty") || "").toLowerCase();
    const q = (url.searchParams.get("q") || "").toLowerCase();
    let list = doctors;
    if (spec && spec !== "all") list = list.filter((d) => d.specialty.toLowerCase() === spec);
    if (q) {
      list = list.filter(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          d.specialty.toLowerCase().includes(q) ||
          d.qualifications.toLowerCase().includes(q)
      );
    }
    const specialties = [...new Set(doctors.map((d) => d.specialty))].sort();
    return sendJson(res, 200, { doctors: list, specialties });
  }

  if (pathname === "/api/appointments" && req.method === "GET") {
    const uid = sess.user ? sess.user.id : null;
    const list = uid
      ? store.appointments.filter((a) => a.user_id === uid || !a.user_id)
      : store.appointments;
    return sendJson(res, 200, { appointments: [...list].reverse() });
  }

  if (pathname === "/api/appointments" && req.method === "POST") {
    const body = await readJsonBody(req);
    const patient_name = String(body.patient_name || "").trim();
    const patient_email = String(body.patient_email || "").trim().toLowerCase();
    const patient_phone = String(body.patient_phone || "").trim();
    const doctor_id = String(body.doctor_id || "").trim();
    const appt_date = String(body.appt_date || "").trim();
    const appt_time = String(body.appt_time || "").trim();
    const reason = String(body.reason || "").trim().slice(0, 400);

    if (patient_name.length < 2) return sendJson(res, 400, { error: "Patient name is required." });
    if (!EMAIL_RE.test(patient_email)) return sendJson(res, 400, { error: "Valid email is required." });
    if (!appt_date || !appt_time) return sendJson(res, 400, { error: "Date and time are required." });

    const doc = doctors.find((d) => d.id === doctor_id);
    if (!doc) return sendJson(res, 404, { error: "Selected doctor not found." });

    const appt = {
      id: `APT-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
      user_id: sess.user ? sess.user.id : null,
      patient_name,
      patient_email,
      patient_phone,
      doctor_id: doc.id,
      doctor_name: doc.name,
      specialty: doc.specialty,
      appt_date,
      appt_time,
      reason,
      status: "Confirmed",
      created_at: new Date().toISOString(),
    };
    store.appointments.push(appt);
    saveStore();
    return sendJson(res, 201, { appointment: appt, message: "Appointment confirmed." });
  }

  const cancelMatch = pathname.match(/^\/api\/appointments\/([^/]+)\/cancel$/);
  if (cancelMatch && req.method === "POST") {
    const appt = store.appointments.find((a) => a.id === decodeURIComponent(cancelMatch[1]));
    if (!appt || appt.status === "Cancelled") {
      return sendJson(res, 404, { error: "Appointment not found or already cancelled." });
    }
    appt.status = "Cancelled";
    saveStore();
    return sendJson(res, 200, { message: "Appointment cancelled." });
  }

  if (pathname === "/api/stats" && req.method === "GET") {
    const botRows = store.chat_messages.filter((m) => m.sender === "bot");
    const sessSet = new Set(store.chat_messages.map((m) => m.session_id));
    const catCounts = {};
    const triageCounts = { emergency: 0, urgent: 0, routine: 0, info: 0 };
    const symCounts = {};
    let confSum = 0;
    let confN = 0;
    botRows.forEach((r) => {
      const cat = r.category || "General";
      catCounts[cat] = (catCounts[cat] || 0) + 1;
      const tri = r.triage || "info";
      triageCounts[tri] = (triageCounts[tri] || 0) + 1;
      if (r.confidence > 0) {
        confSum += r.confidence;
        confN += 1;
      }
      (r.symptoms || []).forEach((s) => {
        symCounts[s.name] = (symCounts[s.name] || 0) + 1;
      });
    });
    return sendJson(res, 200, {
      total_users: store.users.length,
      total_messages: store.chat_messages.length,
      total_sessions: sessSet.size,
      total_appointments: store.appointments.filter((a) => a.status === "Confirmed").length,
      emergency_alerts: triageCounts.emergency,
      avg_confidence: confN ? Number(((confSum / confN) * 100).toFixed(1)) : 0,
      total_intents: intents.length,
      total_doctors: doctors.length,
      triage_breakdown: triageCounts,
      category_distribution: Object.entries(catCounts).sort((a, b) => b[1] - a[1]).map(([label, count]) => ({ label, count })),
      top_symptoms: Object.entries(symCounts).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, count]) => ({ label, count })),
      recent_interactions: [...botRows].reverse().slice(0, 8),
    });
  }

  if (pathname === "/api/faq" && req.method === "GET") {
    const q = (url.searchParams.get("q") || "").toLowerCase().trim();
    const cat = (url.searchParams.get("category") || "").toLowerCase().trim();
    let items = intents
      .filter((i) => !["greeting", "goodbye", "thanks", "about_bot"].includes(i.tag))
      .map((i) => ({
        tag: i.tag,
        category: i.category || "General",
        triage: i.triage || "info",
        question: (i.patterns?.[0] || "").replace(/^./, (c) => c.toUpperCase()),
        answer: i.responses?.[0] || "",
        specialty: i.specialty || "General Physician",
        keywords: (i.patterns || []).slice(0, 5),
      }));
    const categories = [...new Set(items.map((i) => i.category))].sort();
    if (cat && cat !== "all") items = items.filter((i) => i.category.toLowerCase() === cat);
    if (q) {
      items = items.filter(
        (i) =>
          i.question.toLowerCase().includes(q) ||
          i.answer.toLowerCase().includes(q) ||
          i.specialty.toLowerCase().includes(q) ||
          i.keywords.some((kw) => kw.toLowerCase().includes(q))
      );
    }
    return sendJson(res, 200, { items, categories });
  }

  sendJson(res, 404, { error: "Not Found" });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`CarePulse AI preview server running at http://127.0.0.1:${PORT}`);
});
