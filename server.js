
const express = require("express");
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const { WebSocketServer, WebSocket } = require("ws");

const app = express();
const PORT = process.env.PORT || 3000;
const AGENT_TOKEN = process.env.AGENT_TOKEN || "change-this-token";

app.use(express.json({ limit: "200kb" }));
app.use(express.static(path.join(__dirname, "public")));

const agents = new Map(); // deviceId -> ws
const pending = new Map(); // requestId -> { resolve, reject, timer }

function sendCommand(deviceId, action, payload = {}) {
  const ws = agents.get(deviceId);
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    return Promise.reject(new Error("الوكيل المحلي غير متصل بالشبكة حالياً"));
  }

  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("انتهت مهلة رد الوكيل المحلي"));
    }, 15000);

    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ type: "command", id, action, payload }));
  });
}

// فحص حالة الأجهزة المتصلة
app.get("/api/devices", (_req, res) => {
  const list = [];
  for (const [deviceId, ws] of agents.entries()) {
    if (ws.readyState === WebSocket.OPEN) {
      list.push({ deviceId, connected: true });
    }
  }
  res.json({ ok: true, devices: list });
});

// جلب المتصلين النشطين عبر الوكيل المحلي
app.post("/api/active", async (req, res) => {
  const { deviceId, host = "172.16.0.1", port = 8728, user, password } = req.body || {};
  if (!deviceId || !user || !password) {
    return res.status(400).json({ ok: false, error: "أدخل deviceId واسم المستخدم وكلمة المرور" });
  }

  try {
    const data = await sendCommand(deviceId, "active", {
      host: String(host).trim(),
      port: Number(port) || 8728,
      user: String(user).trim(),
      password: String(password)
    });
    res.json({ ok: true, data });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

// إنشاء كرت هوت سبوت عبر الوكيل المحلي
app.post("/api/voucher", async (req, res) => {
  const {
    deviceId,
    host = "172.16.0.1",
    port = 8728,
    user,
    password,
    username,
    voucherPassword,
    profile = "default"
  } = req.body || {};

  if (!deviceId || !user || !password || !username) {
    return res.status(400).json({ ok: false, error: "بيانات الكرت أو الاتصال ناقصة" });
  }

  try {
    const data = await sendCommand(deviceId, "create_voucher", {
      host: String(host).trim(),
      port: Number(port) || 8728,
      user: String(user).trim(),
      password: String(password),
      username: String(username).trim(),
      voucherPassword: String(voucherPassword || username),
      profile: String(profile).trim()
    });
    res.json({ ok: true, data });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws-agent" });

wss.on("connection", (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const token = url.searchParams.get("token");
  const deviceId = (url.searchParams.get("deviceId") || "").trim();

  if (token !== AGENT_TOKEN || !deviceId) {
    ws.close(4001, "Unauthorized");
    return;
  }

  agents.set(deviceId, ws);

  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "result" && msg.id && pending.has(msg.id)) {
        const item = pending.get(msg.id);
        clearTimeout(item.timer);
        pending.delete(msg.id);
        if (msg.ok) item.resolve(msg.data);
        else item.reject(new Error(msg.error || "فشل تنفيذ الأمر في الراوتر"));
      }
    } catch (_) {}
  });

  ws.on("close", () => {
    if (agents.get(deviceId) === ws) {
      agents.delete(deviceId);
    }
  });
});

server.listen(PORT, () => {
  console.log(`Server listening on ${PORT}`);
});
