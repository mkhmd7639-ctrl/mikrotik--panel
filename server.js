const express = require("express");
const crypto = require("crypto");
const http = require("http");
const { WebSocketServer, WebSocket } = require("ws");
const { createClient } = require("@supabase/supabase-js");

const app = express();
app.use(express.json({ limit: "100kb" }));
app.use(express.static("public"));

const PORT = process.env.PORT || 3000;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Missing Supabase environment variables. See .env.example and README.md");
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

const agents = new Map();       // device id -> websocket
const pending = new Map();      // request id -> resolver

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const randomToken = () => crypto.randomBytes(32).toString("base64url");

async function requireUser(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token) return res.status(401).json({ error: "سجّل الدخول أولاً." });
    const { data, error } = await authClient.auth.getUser(token);
    if (error || !data.user) return res.status(401).json({ error: "جلسة الدخول غير صالحة." });
    req.user = data.user;
    next();
  } catch {
    res.status(401).json({ error: "تعذر التحقق من الحساب." });
  }
}

async function ownedDevice(userId, deviceId) {
  const { data, error } = await admin.from("devices")
    .select("id, owner_id, name, agent_key_hash, created_at")
    .eq("id", deviceId).eq("owner_id", userId).maybeSingle();
  if (error) throw error;
  return data;
}

function askAgent(deviceId, action, payload = {}) {
  const ws = agents.get(deviceId);
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    throw new Error("وكيل الاتصال غير متصل. شغّل agent داخل شبكة الراوتر أولاً.");
  }
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("انتهت مهلة الرد من جهاز الشبكة."));
    }, 15000);
    pending.set(id, result => {
      clearTimeout(timer);
      if (result.error) reject(new Error(result.error));
      else resolve(result.data);
    });
    ws.send(JSON.stringify({ type: "command", id, action, payload }));
  });
}

app.get("/config.js", (_req, res) => {
  res.type("application/javascript").send(
    `window.APP_CONFIG=${JSON.stringify({ supabaseUrl: SUPABASE_URL, supabaseAnonKey: SUPABASE_ANON_KEY })};`
  );
});

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "mikrotik-manager" }));

app.get("/api/devices", requireUser, async (req, res) => {
  const { data, error } = await admin.from("devices")
    .select("id,name,created_at").eq("owner_id", req.user.id).order("created_at", { ascending: false });
  if (error) return res.status(500).json({ error: "تعذر قراءة الأجهزة." });
  res.json((data || []).map(d => ({ ...d, agentOnline: agents.has(d.id) })));
});

app.post("/api/devices", requireUser, async (req, res) => {
  try {
    const name = String(req.body.name || "").trim().slice(0, 80);
    if (!name) return res.status(400).json({ error: "اكتب اسم الجهاز." });
    const id = crypto.randomUUID();
    const key = randomToken();
    const { error } = await admin.from("devices").insert({
      id, owner_id: req.user.id, name, agent_key_hash: sha256(key)
    });
    if (error) return res.status(500).json({ error: "تعذر إنشاء الجهاز. تأكد من تنفيذ schema.sql." });
    // Show this key once only. The database stores only its SHA-256 hash.
    res.status(201).json({ id, name, agentKey: key, warning: "انسخ مفتاح الوكيل الآن؛ لن يظهر مرة أخرى." });
  } catch {
    res.status(500).json({ error: "حدث خطأ أثناء إضافة الجهاز." });
  }
});

app.get("/api/devices/:id/dashboard", requireUser, async (req, res) => {
  try {
    const device = await ownedDevice(req.user.id, req.params.id);
    if (!device) return res.status(404).json({ error: "الجهاز غير موجود في حسابك." });
    const data = await askAgent(device.id, "dashboard");
    res.json(data);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

app.post("/api/devices/:id/cards", requireUser, async (req, res) => {
  try {
    const device = await ownedDevice(req.user.id, req.params.id);
    if (!device) return res.status(404).json({ error: "الجهاز غير موجود في حسابك." });
    const count = Math.max(1, Math.min(100, Number(req.body.count) || 1));
    const prefix = String(req.body.prefix || "mm-").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 12) || "mm-";
    const profile = String(req.body.profile || "default").slice(0, 64);
    const data = await askAgent(device.id, "create-cards", { count, prefix, profile });
    res.json(data);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname !== "/agent") return socket.destroy();
  wss.handleUpgrade(req, socket, head, ws => wss.emit("connection", ws, req, url));
});

wss.on("connection", async (ws, _req, url) => {
  const deviceId = url.searchParams.get("device_id") || "";
  const key = url.searchParams.get("key") || "";
  if (!deviceId || !key || key.length < 30) return ws.close(1008, "Invalid credentials");

  const { data: device, error } = await admin.from("devices")
    .select("id,agent_key_hash").eq("id", deviceId).maybeSingle();

  if (error || !device || !crypto.timingSafeEqual(
    Buffer.from(device.agent_key_hash || "", "hex"),
    Buffer.from(sha256(key), "hex")
  )) return ws.close(1008, "Unauthorized agent");

  const old = agents.get(deviceId);
  if (old && old !== ws) old.close(1000, "Replaced by newer agent");
  agents.set(deviceId, ws);

  ws.on("message", raw => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type !== "result" || !msg.id || !pending.has(msg.id)) return;
      const done = pending.get(msg.id);
      pending.delete(msg.id);
      done(msg);
    } catch {}
  });
  ws.on("close", () => {
    if (agents.get(deviceId) === ws) agents.delete(deviceId);
  });
});

server.listen(PORT, () => console.log(`MikroTik Manager listening on ${PORT}`));
