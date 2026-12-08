require("dotenv").config();
const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { isDeepStrictEqual } = require("util");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const pdfParse = require("pdf-parse");
const AdmZip = require("adm-zip");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const DEFAULT_JWT_SECRET = "development-only-change-this-secret";
const JWT_SECRET = process.env.JWT_SECRET || DEFAULT_JWT_SECRET;
const PASSWORDLESS_LOCAL_ACCESS = process.env.NODE_ENV !== "production";
if (process.env.NODE_ENV === "production") {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || process.env.JWT_SECRET === DEFAULT_JWT_SECRET) {
    throw new Error("Production requires a unique JWT_SECRET of at least 32 characters.");
  }
  if (typeof process.env.OWNER_PASSWORD !== "string" || process.env.OWNER_PASSWORD.length < 12) {
    throw new Error("Production requires an OWNER_PASSWORD of at least 12 characters.");
  }
}
const ROOT = __dirname;
const DATA_DIR = path.resolve(process.env.SYNORA_DATA_DIR || path.join(ROOT, "data"));
const UPLOAD_DIR = path.resolve(process.env.SYNORA_UPLOAD_DIR || path.join(ROOT, "uploads"));
const DB_FILE = path.join(DATA_DIR, "store.json");

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, JSON.stringify({ users: [], records: {}, files: {}, activity: {} }, null, 2));

function normalizeEmail(value) {
  if (typeof value !== "string") return "";
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

function readDB() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, "utf8")); }
  catch (error) { throw new Error(`Could not read SYNORA data store: ${error.message}`); }
}
function writeDB(db) {
  const tmp = DB_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}
function initializeAccounts() {
  const db = readDB();
  if (!db || typeof db !== "object" || Array.isArray(db)) {
    throw new Error("SYNORA data store must contain a JSON object; no data was changed.");
  }
  const users = Array.isArray(db.users) ? db.users : [];
  const legacyUsers = users.filter(user => user && user.role !== "owner" && user.role !== "viewer");
  const owners = users.filter(user => user && user.role === "owner");
  const existingViewers = users.filter(user => user && user.role === "viewer");
  let owner = owners[0];

  if (db.users !== undefined && !Array.isArray(db.users)) {
    throw new Error("SYNORA account data is invalid; no data was changed.");
  }
  if (owners.length > 1 || legacyUsers.length > 1 || (owner && legacyUsers.length)) {
    throw new Error("Cannot safely migrate multiple existing accounts to Owner and Viewer workspaces.");
  }

  if (!owner) {
    const legacy = legacyUsers[0];
    owner = {
      id: legacy?.id || crypto.randomUUID(),
      role: "owner",
      name: "Owner",
      createdAt: legacy?.createdAt || new Date().toISOString()
    };
  }

  const normalizedViewers = [];
  const viewerNames = new Set();
  for (let index = 0; index < existingViewers.length; index++) {
    const user = existingViewers[index];
    let name = typeof user.name === "string" && user.name.trim() ? user.name.trim().slice(0, 60) : `Viewer ${index + 1}`;
    const baseName = name;
    let suffix = 2;
    while (viewerNames.has(name.toLowerCase())) {
      const marker = ` (${suffix++})`;
      name = baseName.slice(0, 60 - marker.length) + marker;
    }
    viewerNames.add(name.toLowerCase());
    const hasPassword = typeof user.passwordSalt === "string" && /^[a-f0-9]{32}$/i.test(user.passwordSalt)
      && typeof user.passwordHash === "string" && /^[a-f0-9]{128}$/i.test(user.passwordHash);
    normalizedViewers.push({
      id: user.id || crypto.randomUUID(),
      role: "viewer",
      name,
      ...(normalizeEmail(user.email) ? { email: normalizeEmail(user.email) } : {}),
      createdAt: user.createdAt || new Date().toISOString(),
      tokenVersion: Number.isSafeInteger(user.tokenVersion) && user.tokenVersion >= 0 ? user.tokenVersion : 0,
      ...(hasPassword ? { passwordSalt: user.passwordSalt, passwordHash: user.passwordHash } : { needsPasswordReset: true }),
      ...(user.disabledAt ? { disabledAt: user.disabledAt } : {})
    });
  }

  const ownerUser = {
    id: owner.id,
    role: "owner",
    name: "Owner",
    createdAt: owner.createdAt || new Date().toISOString(),
    tokenVersion: Number.isSafeInteger(owner.tokenVersion) && owner.tokenVersion >= 0 ? owner.tokenVersion : 0,
    ...(normalizeEmail(owner.email) ? { email: normalizeEmail(owner.email) } : {})
  };
  if (!ownerUser.id || normalizedViewers.some(user => !user.id || user.id === ownerUser.id)
    || new Set(normalizedViewers.map(user => user.id)).size !== normalizedViewers.length) {
    throw new Error("Viewer account IDs are duplicated or invalid; no data was changed.");
  }
  db.users = [ownerUser, ...normalizedViewers];
  db.records ||= {};
  db.files ||= {};
  db.activity ||= {};
  for (const user of db.users) {
    db.records[user.id] ||= {};
    db.files[user.id] ||= [];
    db.activity[user.id] ||= { totalSeconds: 0 };
  }
  writeDB(db);
}
initializeAccounts();

function safeUser(user) {
  return {
    id: user.id,
    name: user.role === "owner" ? "Owner" : user.name,
    role: user.role,
    createdAt: user.createdAt,
    ...(normalizeEmail(user.email) ? { email: normalizeEmail(user.email) } : {}),
    ...(user.role === "viewer" && user.needsPasswordReset ? { needsPasswordReset: true } : {})
  };
}
function tokenFor(user) {
  return jwt.sign({ sub: user.id, role: user.role, ver: user.tokenVersion || 0 }, JWT_SECRET, { expiresIn: "7d" });
}
function derivePassword(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey.toString("hex"));
    });
  });
}
async function createPasswordCredentials(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return { passwordSalt: salt, passwordHash: await derivePassword(password, salt) };
}
async function verifyPassword(password, user) {
  if (typeof user.passwordSalt !== "string" || typeof user.passwordHash !== "string"
    || !/^[a-f0-9]{32}$/i.test(user.passwordSalt) || !/^[a-f0-9]{128}$/i.test(user.passwordHash)) return false;
  const expected = Buffer.from(user.passwordHash, "hex");
  const supplied = Buffer.from(await derivePassword(password, user.passwordSalt), "hex");
  return crypto.timingSafeEqual(supplied, expected);
}

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "2mb" }));

// Static files: the page is public/index.html (SYNORA v3.0).
// Only these files are served from the project root; server.js, store.json, .env etc. stay private.
const PUBLIC_FILES = new Set([
  "app.js", "styles.css", "themes.css",
  "synora-bg.jpg.webp", "synora-icon.png", "synora-logo.png"
]);
app.get("/", (req, res) => res.sendFile(path.join(ROOT, "public", "index.html")));
app.get("/:file", (req, res, next) => {
  if (PUBLIC_FILES.has(req.params.file)) return res.sendFile(path.join(ROOT, req.params.file));
  next();
});
app.use("/api/auth", rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false }));

function auth(req, res, next) {
  if (PASSWORDLESS_LOCAL_ACCESS) {
    const db = readDB();
    const owner = db.users.find(user => user.role === "owner");
    if (!owner) return res.status(503).json({ error: "The Owner workspace is not available." });
    req.user = owner;
    return next();
  }
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET);
  } catch {
    return res.status(401).json({ error: "Please sign in to continue." });
  }
  const db = readDB();
  const user = db.users.find(u => u.id === payload.sub);
  if (!user || user.disabledAt || !["owner", "viewer"].includes(user.role)
    || payload.role !== user.role || payload.ver !== (user.tokenVersion || 0)) {
    return res.status(401).json({ error: "Please sign in again with an Owner or Viewer password." });
  }
  req.user = user;
  next();
}

app.post("/api/auth/login", async (req, res, next) => {
  const { role, name, email, password } = req.body || {};
  if (!["owner", "viewer"].includes(role) || typeof password !== "string" || password.length > 256) {
    return res.status(400).json({ error: "Choose Owner or Viewer and enter its password." });
  }
  if (role === "viewer" && (typeof name !== "string" || !name.trim() || name.trim().length > 254)) {
    return res.status(400).json({ error: "Enter your Viewer email or account name." });
  }
  try {
    const db = readDB();
    let user;
    if (role === "owner") {
      user = db.users.find(account => account.role === "owner");
      if (user && user.email && normalizeEmail(email) !== normalizeEmail(user.email)) {
        return res.status(401).json({ error: "The selected workspace credentials are incorrect." });
      }
      const ownerPassword = process.env.OWNER_PASSWORD;
      if (!ownerPassword || ownerPassword.length < 8) {
        return res.status(503).json({ error: "Set OWNER_PASSWORD (at least 8 characters) in the server .env file." });
      }
      const suppliedHash = crypto.createHash("sha256").update(password, "utf8").digest();
      const configuredHash = crypto.createHash("sha256").update(ownerPassword, "utf8").digest();
      if (!crypto.timingSafeEqual(suppliedHash, configuredHash)) {
        return res.status(401).json({ error: "The selected workspace password is incorrect." });
      }
    } else {
      const viewerName = typeof name === "string" ? name.trim().toLowerCase() : "";
      const viewerEmail = normalizeEmail(name);
      user = db.users.find(account => account.role === "viewer"
        && (account.name.toLowerCase() === viewerName || (viewerEmail && normalizeEmail(account.email) === viewerEmail)));
      if (!user || user.disabledAt || user.needsPasswordReset || !(await verifyPassword(password, user))) {
        return res.status(401).json({ error: "Viewer name or password is incorrect." });
      }
    }
    if (!user) return res.status(500).json({ error: "The selected workspace is not available. Restart SYNORA or contact its owner." });
    res.json({ token: tokenFor(user), user: safeUser(user) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/register", rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false }), async (req, res, next) => {
  if (PASSWORDLESS_LOCAL_ACCESS) return res.status(403).json({ error: "Viewer self-signup is available only when password sign-in is enabled." });
  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;
  if (!email) return res.status(400).json({ error: "Enter a valid email address." });
  if (typeof password !== "string" || password.length < 12 || password.length > 256) {
    return res.status(400).json({ error: "Use a password between 12 and 256 characters." });
  }
  try {
    const db = readDB();
    const emailInUse = db.users.some(account => account.role === "owner"
      ? normalizeEmail(account.email) === email
      : account.role === "viewer" && (
        normalizeEmail(account.email) === email || (!account.email && account.name.toLowerCase() === email)
      ));
    if (emailInUse) return res.status(409).json({ error: "An account with that email already exists." });

    const credentials = await createPasswordCredentials(password);
    const viewer = {
      id: crypto.randomUUID(),
      role: "viewer",
      name: email.split("@")[0].slice(0, 60) || "Viewer",
      email,
      createdAt: new Date().toISOString(),
      tokenVersion: 0,
      ...credentials
    };
    db.users.push(viewer);
    db.records[viewer.id] = {};
    db.files[viewer.id] = [];
    db.activity[viewer.id] = { totalSeconds: 0 };
    writeDB(db);
    res.status(201).json({ token: tokenFor(viewer), user: safeUser(viewer) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/me", auth, (req, res) => res.json({ user: safeUser(req.user), passwordless: PASSWORDLESS_LOCAL_ACCESS }));

app.put("/api/owner/email", auth, (req, res, next) => {
  if (req.user.role !== "owner") return res.status(403).json({ error: "Only the Owner can change the Owner sign-in email." });
  const email = normalizeEmail(req.body?.email);
  if (!email) return res.status(400).json({ error: "Enter a valid email address." });
  try {
    const db = readDB();
    const owner = db.users.find(account => account.id === req.user.id && account.role === "owner");
    if (!owner) return res.status(404).json({ error: "Owner account not found." });
    const emailInUse = db.users.some(account => account.id !== owner.id && (
      normalizeEmail(account.email) === email || (account.role === "viewer" && !account.email && account.name.toLowerCase() === email)
    ));
    if (emailInUse) return res.status(409).json({ error: "That email is already used by a Viewer account." });
    owner.email = email;
    writeDB(db);
    res.json({ user: safeUser(owner) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/viewers", auth, (req, res) => {
  if (req.user.role !== "owner") return res.status(403).json({ error: "Only the Owner can manage Viewer accounts." });
  const db = readDB();
  res.json({ viewers: db.users.filter(user => user.role === "viewer").map(safeUser) });
});

app.post("/api/viewers", auth, async (req, res, next) => {
  if (req.user.role !== "owner") return res.status(403).json({ error: "Only the Owner can create Viewer accounts." });
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  const password = req.body?.password;
  if (!name || name.length > 60 || typeof password !== "string" || password.length < 12 || password.length > 256) {
    return res.status(400).json({ error: "Enter a Viewer name (up to 60 characters) and a unique password of at least 12 characters." });
  }
  try {
    const db = readDB();
    if (db.users.some(user => user.role === "viewer" && user.name.toLowerCase() === name.toLowerCase())) {
      return res.status(409).json({ error: "That Viewer name is already in use." });
    }
    const credentials = await createPasswordCredentials(password);
    const viewer = {
      id: crypto.randomUUID(), role: "viewer", name, createdAt: new Date().toISOString(),
      tokenVersion: 0, ...credentials
    };
    db.users.push(viewer);
    db.records[viewer.id] = {};
    db.files[viewer.id] = [];
    db.activity[viewer.id] = { totalSeconds: 0 };
    writeDB(db);
    res.status(201).json({ user: safeUser(viewer) });
  } catch (error) {
    next(error);
  }
});

app.put("/api/viewers/:id/password", auth, async (req, res, next) => {
  if (req.user.role !== "owner") return res.status(403).json({ error: "Only the Owner can reset Viewer passwords." });
  const password = req.body?.password;
  if (typeof password !== "string" || password.length < 12 || password.length > 256) {
    return res.status(400).json({ error: "Use a new Viewer password of at least 12 characters." });
  }
  try {
    const db = readDB();
    const viewer = db.users.find(user => user.id === req.params.id && user.role === "viewer");
    if (!viewer) return res.status(404).json({ error: "Viewer account not found." });
    if ((viewer.tokenVersion || 0) >= Number.MAX_SAFE_INTEGER) {
      return res.status(409).json({ error: "This account cannot be updated further." });
    }
    Object.assign(viewer, await createPasswordCredentials(password));
    viewer.tokenVersion = (viewer.tokenVersion || 0) + 1;
    delete viewer.needsPasswordReset;
    writeDB(db);
    res.json({ user: safeUser(viewer) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/activity", auth, (req, res) => {
  const db = readDB();
  const activity = db.activity?.[req.user.id];
  res.json({ totalSeconds: Number.isSafeInteger(activity?.totalSeconds) && activity.totalSeconds >= 0 ? activity.totalSeconds : 0 });
});

app.post("/api/activity", auth, (req, res) => {
  const seconds = req.body?.seconds;
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 60) {
    return res.status(400).json({ error: "Activity updates must contain between 1 and 60 seconds." });
  }
  const db = readDB();
  db.activity ||= {};
  const totalSeconds = Number.isSafeInteger(db.activity[req.user.id]?.totalSeconds) ? db.activity[req.user.id].totalSeconds : 0;
  if (totalSeconds > Number.MAX_SAFE_INTEGER - seconds) {
    return res.status(409).json({ error: "The activity time total cannot be increased further." });
  }
  db.activity[req.user.id] = { totalSeconds: totalSeconds + seconds };
  writeDB(db);
  res.json({ totalSeconds: db.activity[req.user.id].totalSeconds });
});

// Generic per-user records: tasks, notes, plans, expenses, settings, focus sessions.
app.get("/api/records/:type", auth, (req, res) => {
  const allowed = ["tasks", "notes", "plans", "expenses", "focus", "settings"];
  if (!allowed.includes(req.params.type)) return res.status(404).json({ error: "Unknown data section." });
  const db = readDB();
  res.json(db.records[req.user.id]?.[req.params.type] || []);
});

app.put("/api/finance/budget", auth, (req, res) => {
  const monthlyAmount = req.body?.monthlyAmount;
  const monthsRemaining = req.body?.monthsRemaining;
  if (!Number.isFinite(monthlyAmount) || monthlyAmount <= 0 || monthlyAmount > 1_000_000_000
    || !Number.isSafeInteger(monthsRemaining) || monthsRemaining < 1 || monthsRemaining > 1200) {
    return res.status(400).json({ error: "Enter a monthly budget above ₹0 and a whole number of months from 1 to 1,200." });
  }
  const db = readDB();
  db.records[req.user.id] ||= {};
  const settings = Array.isArray(db.records[req.user.id].settings) ? db.records[req.user.id].settings : [];
  const index = settings.findIndex(item => item && item.key === "financeBudget");
  const previous = index >= 0 ? settings[index] : null;
  const budget = { ...(previous || {}), key: "financeBudget", monthlyAmount, monthsRemaining };
  if (index >= 0) settings[index] = budget;
  else settings.push(budget);
  db.records[req.user.id].settings = settings;
  writeDB(db);
  res.json({ budget });
});

app.delete("/api/finance/expenses/:id", auth, (req, res) => {
  const db = readDB();
  const expenses = db.records[req.user.id]?.expenses;
  if (!Array.isArray(expenses)) return res.status(404).json({ error: "Expense not found." });
  const index = expenses.findIndex(expense => expense && expense.id === req.params.id);
  if (index < 0) return res.status(404).json({ error: "Expense not found." });
  expenses.splice(index, 1);
  writeDB(db);
  res.json({ ok: true });
});

const COLOR_THEMES = new Set(["powder-blue", "sage", "mint", "lavender", "teal", "turquoise"]);
app.put("/api/preferences/theme", auth, (req, res) => {
  const theme = req.body?.theme;
  if (typeof theme !== "string" || !COLOR_THEMES.has(theme)) {
    return res.status(400).json({ error: "Choose a valid SYNORA color theme." });
  }
  const db = readDB();
  db.records[req.user.id] ||= {};
  const settings = Array.isArray(db.records[req.user.id].settings) ? db.records[req.user.id].settings : [];
  const index = settings.findIndex(item => item && item.key === "colorTheme");
  const preference = { key: "colorTheme", value: theme };
  if (index >= 0) settings[index] = preference;
  else settings.push(preference);
  db.records[req.user.id].settings = settings;
  writeDB(db);
  res.json({ theme });
});

const VIEWER_ADD_ONLY_TYPES = new Set(["tasks", "notes", "plans", "expenses", "focus"]);
function canAppendOnly(previous, next) {
  if (next.length < previous.length) return false;
  for (let i = 0; i < previous.length; i++) {
    if (!isDeepStrictEqual(previous[i], next[i])) return false;
  }
  const ids = new Set(previous.map(item => item && item.id).filter(id => typeof id === "string"));
  for (const item of next.slice(previous.length)) {
    if (!item || typeof item !== "object" || Array.isArray(item) || typeof item.id !== "string" || !item.id || ids.has(item.id)) {
      return false;
    }
    ids.add(item.id);
  }
  return true;
}

app.put("/api/records/:type", auth, (req, res) => {
  const allowed = ["tasks", "notes", "plans", "expenses", "focus", "settings"];
  if (!allowed.includes(req.params.type)) return res.status(404).json({ error: "Unknown data section." });
  if (!Array.isArray(req.body?.items)) return res.status(400).json({ error: "Expected an items array." });
  if (req.user.role === "viewer" && req.body.items.length > 5000) {
    return res.status(413).json({ error: "A workspace can contain up to 5,000 records in each section." });
  }
  if (JSON.stringify(req.body.items).length > 1_000_000) return res.status(413).json({ error: "This data update is too large." });
  const db = readDB();
  if (req.user.role === "viewer") {
    if (!VIEWER_ADD_ONLY_TYPES.has(req.params.type)) {
      return res.status(403).json({ error: "Viewer access cannot change workspace settings." });
    }
    const previous = db.records[req.user.id]?.[req.params.type] || [];
    if (!canAppendOnly(previous, req.body.items)) {
      return res.status(403).json({ error: "Viewer access can add new records but cannot edit or remove existing records." });
    }
  }
  db.records[req.user.id] ||= {};
  db.records[req.user.id][req.params.type] = req.body.items.slice(0, 5000);
  writeDB(db);
  res.json({ ok: true });
});

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(UPLOAD_DIR, req.user.id)),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).slice(0, 12);
    cb(null, crypto.randomUUID() + ext);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024, files: 40 },
  fileFilter: (req, file, cb) => {
    // Store ordinary study/work files. Executables and scripts are not accepted.
    const ext = path.extname(file.originalname).toLowerCase();
    const blocked = [".exe", ".bat", ".cmd", ".com", ".msi", ".ps1", ".sh", ".js", ".html", ".htm", ".php"];
    if (blocked.includes(ext)) return cb(new Error("This file type is not accepted."));
    cb(null, true);
  }
});
function cleanName(s) { return path.basename(String(s || "file")).replace(/[^\w.\- ()]/g, "_").slice(0, 140); }
const FILE_SUBJECTS = new Set(["CS", "English", "Graphics", "MAC 1", "MAC 2", "Mechanics", "Physics", "Yoga", "Chemistry", "DSA", "Ecology", "EEE"]);
const FILE_RESOURCE_TYPES = new Set(["Study Material", "PYQs", "Labs"]);

app.get("/api/files", auth, (req, res) => {
  const db = readDB();
  res.json(db.files[req.user.id] || []);
});

app.post("/api/files", auth, (req, res, next) => {
  fs.mkdirSync(path.join(UPLOAD_DIR, req.user.id), { recursive: true });
  next();
}, upload.array("files", 40), (req, res) => {
  const subject = req.body?.subject;
  const resourceType = req.body?.resourceType;
  if (!FILE_SUBJECTS.has(subject) || !FILE_RESOURCE_TYPES.has(resourceType)) {
    for (const file of req.files || []) {
      if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
    }
    return res.status(400).json({ error: "Choose a valid subject and resource type before uploading files." });
  }
  const db = readDB();
  db.files[req.user.id] ||= [];
  const added = (req.files || []).map(f => ({
    id: crypto.randomUUID(), name: cleanName(f.originalname), storedName: f.filename,
    size: f.size, mime: f.mimetype, subject, resourceType, uploadedAt: new Date().toISOString()
  }));
  db.files[req.user.id].push(...added);
  writeDB(db);
  res.json({ files: added });
});

app.get("/api/files/:id/download", auth, (req, res) => {
  const db = readDB();
  const file = (db.files[req.user.id] || []).find(f => f.id === req.params.id);
  if (!file) return res.status(404).json({ error: "File not found." });
  const full = path.join(UPLOAD_DIR, req.user.id, file.storedName);
  if (!fs.existsSync(full)) return res.status(404).json({ error: "Stored file is missing." });
  res.download(full, file.name);
});

app.delete("/api/files/:id", auth, (req, res) => {
  if (req.user.role !== "owner") return res.status(403).json({ error: "Viewer access cannot delete uploaded files." });
  const db = readDB();
  const list = db.files[req.user.id] || [];
  const file = list.find(f => f.id === req.params.id);
  if (!file) return res.status(404).json({ error: "File not found." });
  const full = path.join(UPLOAD_DIR, req.user.id, file.storedName);
  if (fs.existsSync(full)) fs.unlinkSync(full);
  db.files[req.user.id] = list.filter(f => f.id !== req.params.id);
  writeDB(db);
  res.json({ ok: true });
});

app.get("/api/files/:id/extract", auth, async (req, res) => {
  const db = readDB();
  const file = (db.files[req.user.id] || []).find(f => f.id === req.params.id);
  if (!file) return res.status(404).json({ error: "File not found." });
  const full = path.join(UPLOAD_DIR, req.user.id, file.storedName);
  const ext = path.extname(file.name).toLowerCase();
  try {
    let text = "";
    if (ext === ".pdf") {
      const parsed = await pdfParse(fs.readFileSync(full));
      text = parsed.text;
    } else if (ext === ".pptx") {
      const zip = new AdmZip(full);
      text = zip.getEntries()
        .filter(e => /^ppt\/slides\/slide\d+\.xml$/i.test(e.entryName))
        .sort((a, b) => a.entryName.localeCompare(b.entryName, undefined, { numeric: true }))
        .map(e => e.getData().toString("utf8").replace(/<a:br\/>/g, "\n").replace(/<\/a:p>/g, "\n").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"))
        .join("\n");
    } else if ([".txt", ".md", ".csv"].includes(ext)) {
      text = fs.readFileSync(full, "utf8");
    } else {
      return res.status(415).json({ error: "Text extraction is supported for PDF, PPTX, TXT, MD and CSV files." });
    }
    res.json({ name: file.name, text: text.slice(0, 60000) });
  } catch {
    res.status(500).json({ error: "Could not read this file. It may be scanned or password-protected." });
  }
});

app.get("/api/backup", auth, (req, res) => {
  const db = readDB();
  const backup = {
    version: 1, exportedAt: new Date().toISOString(),
    records: db.records[req.user.id] || {}, files: db.files[req.user.id] || [],
    activity: db.activity?.[req.user.id] || { totalSeconds: 0 }
  };
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Disposition", 'attachment; filename="synora-backup.json"');
  res.send(JSON.stringify(backup, null, 2));
});

app.post("/api/restore", auth, (req, res) => {
  if (req.user.role !== "owner") return res.status(403).json({ error: "Viewer access cannot restore backups." });
  const { backup } = req.body || {};
  if (!backup || typeof backup !== "object" || !backup.records) return res.status(400).json({ error: "Invalid backup file." });
  const allowed = ["tasks", "notes", "plans", "expenses", "focus", "settings"];
  const records = {};
  for (const key of allowed) records[key] = Array.isArray(backup.records[key]) ? backup.records[key].slice(0, 5000) : [];
  const db = readDB();
  db.records[req.user.id] = records;
  if (backup.activity && typeof backup.activity === "object") {
    const totalSeconds = backup.activity.totalSeconds;
    db.activity ||= {};
    db.activity[req.user.id] = { totalSeconds: Number.isSafeInteger(totalSeconds) && totalSeconds >= 0 ? totalSeconds : 0 };
  }
  writeDB(db);
  res.json({ ok: true, message: "Your SYNORA data was restored. File attachments must be uploaded again if they were not included in the backup." });
});

app.get("*", (req, res) => res.sendFile(path.join(ROOT, "public", "index.html")));
app.use((err, req, res, next) => {
  const message = err instanceof multer.MulterError
    ? (err.code === "LIMIT_FILE_SIZE" ? "Each file must be 25 MB or smaller." : "Upload limit reached.")
    : (err.message || "Something went wrong.");
  res.status(400).json({ error: message });
});

app.listen(PORT, () => {
  console.log(`SYNORA is running at http://localhost:${PORT}`);
  if (JWT_SECRET === DEFAULT_JWT_SECRET) console.warn("WARNING: Set a unique JWT_SECRET in your .env before using this beyond local testing.");
});
