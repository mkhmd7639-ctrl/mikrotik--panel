const express = require('express');
const { RouterOSAPI } = require('node-routeros');

const app = express();
app.use(express.json());

const HTML_PAGE = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>لوحة إدارة الميكروتك</title>
  <style>
    * { box-sizing: border-box; font-family: Tahoma, Arial, sans-serif; }
    body { margin: 0; background: #0f172a; color: #f8fafc; padding: 14px; }
    .box { max-width: 960px; margin: auto; background: #1e293b; border-radius: 12px; padding: 16px; margin-bottom: 14px; }
    h1, h2 { margin: 0 0 12px; font-size: 18px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
    input, button { width: 100%; padding: 10px; border-radius: 8px; border: 1px solid #334155; font-size: 14px; }
    input { background: #0f172a; color: #fff; }
    button { background: #2563eb; color: #fff; border: none; font-weight: bold; cursor: pointer; }
    button.green { background: #16a34a; }
    button.gray { background: #475569; }
    .stats { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; margin-top: 12px; }
    .card-stat { background: #0f172a; padding: 14px; border-radius: 10px; text-align: center; }
    .card-stat strong { display: block; font-size: 24px; color: #38bdf8; margin-top: 6px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; }
    th, td { border: 1px solid #334155; padding: 8px; text-align: center; }
    th { background: #0f172a; }
    .voucher-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 10px; margin-top: 12px; }
    .voucher { background: #fff; color: #0f172a; border: 2px dashed #0f172a; border-radius: 8px; padding: 10px; text-align: center; }
    .msg { margin-top: 10px; font-size: 13px; color: #fde047; }
    @media print {
      body { background: #fff; color: #000; padding: 0; }
      .no-print { display: none !important; }
      .box { background: #fff; box-shadow: none; padding: 0; }
      .voucher { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="box no-print">
    <h1>إدارة الميكروتك عن بُعد</h1>
    <div class="grid">
      <input id="host" placeholder="IP أو DDNS الراوتر" />
      <input id="port" type="number" value="8728" placeholder="بورت API (8728)" />
      <input id="user" placeholder="اسم المستخدم" />
      <input id="password" type="password" placeholder="كلمة المرور" />
    </div>
    <div style="margin-top:10px" class="grid">
      <button onclick="loadDashboard()">اتصال وتحديث البيانات</button>
      <button class="gray" onclick="window.print()">طباعة الكروت</button>
    </div>
    <div id="msg" class="msg"></div>
    <div class="stats">
      <div class="card-stat">المتصلون النشطون<strong id="activeCount">0</strong></div>
      <div class="card-stat">الأجهزة (DHCP)<strong id="leaseCount">0</strong></div>
    </div>
  </div>

  <div class="box no-print">
    <h2>توليد كروت هوت سبوت</h2>
    <div class="grid">
      <input id="prefix" value="ms-" placeholder="بادئة الكرت" />
      <input id="count" type="number" value="5" min="1" max="50" placeholder="العدد" />
      <input id="profile" value="default" placeholder="اسم الباقة (Profile)" />
      <button class="green" onclick="generateCards()">إنشاء الكروت</button>
    </div>
    <div id="vouchers" class="voucher-grid"></div>
  </div>

  <div class="box no-print">
    <h2>المتصلون النشطون</h2>
    <table>
      <thead><tr><th>المستخدم</th><th>IP</th><th>MAC</th><th>المدة</th></tr></thead>
      <tbody id="activeBody"></tbody>
    </table>
  </div>

  <div class="box no-print">
    <h2>الأجهزة المتصلة (DHCP Leases)</h2>
    <table>
      <thead><tr><th>الاسم</th><th>IP</th><th>MAC</th><th>الحالة</th></tr></thead>
      <tbody id="leaseBody"></tbody>
    </table>
  </div>

  <script>
    function authData() {
      return {
        host: document.getElementById('host').value.trim(),
        port: Number(document.getElementById('port').value || 8728),
        user: document.getElementById('user').value.trim(),
        password: document.getElementById('password').value
      };
    }

    async function loadDashboard() {
      const msg = document.getElementById('msg');
      msg.textContent = 'جاري الاتصال بالراوتر...';
      try {
        const res = await fetch('/api/dashboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(authData())
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'فشل الاتصال');

        document.getElementById('activeCount').textContent = data.active.length;
        document.getElementById('leaseCount').textContent = data.leases.length;

        document.getElementById('activeBody').innerHTML = data.active.map(u =>
          \`<tr><td>\${u.user || ''}</td><td>\${u.address || ''}</td><td>\${u['mac-address'] || ''}</td><td>\${u.uptime || ''}</td></tr>\`
        ).join('') || '<tr><td colspan="4">لا يوجد متصلون</td></tr>';

        document.getElementById('leaseBody').innerHTML = data.leases.map(l =>
          \`<tr><td>\${l['host-name'] || '-'}</td><td>\${l.address || ''}</td><td>\${l['mac-address'] || ''}</td><td>\${l.status || ''}</td></tr>\`
        ).join('') || '<tr><td colspan="4">لا توجد أجهزة</td></tr>';

        msg.textContent = 'تم الاتصال وتحديث البيانات بنجاح.';
      } catch (e) {
        msg.textContent = 'خطأ: ' + e.message;
      }
    }

    async function generateCards() {
      const msg = document.getElementById('msg');
      msg.textContent = 'جاري إنشاء الكروت في الميكروتك...';
      try {
        const res = await fetch('/api/cards', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...authData(),
            prefix: document.getElementById('prefix').value.trim() || 'c-',
            count: Number(document.getElementById('count').value || 1),
            profile: document.getElementById('profile').value.trim() || 'default'
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'فشل إنشاء الكروت');

        const box = document.getElementById('vouchers');
        box.innerHTML = data.cards.map(c =>
          \`<div class="voucher"><strong>\${c.code}</strong><div>الباقة: \${c.profile}</div></div>\`
        ).join('') + box.innerHTML;

        msg.textContent = 'تم إنشاء ' + data.cards.length + ' كروت بنجاح.';
      } catch (e) {
        msg.textContent = 'خطأ: ' + e.message;
      }
    }
  </script>
</body>
</html>`;

app.get('/', (req, res) => {
  res.type('html').send(HTML_PAGE);
});

async function withRouter(creds, fn) {
  if (!creds.host || !creds.user) {
    throw new Error('أدخل IP الراوتر واسم المستخدم');
  }
  const api = new RouterOSAPI({
    host: creds.host,
    port: creds.port || 8728,
    user: creds.user,
    password: creds.password || '',
    timeout: 8
  });
  await api.connect();
  try {
    return await fn(api);
  } finally {
    await api.close();
  }
}

app.post('/api/dashboard', async (req, res) => {
  try {
    const result = await withRouter(req.body, async (api) => {
      const active = await api.write('/ip/hotspot/active/print');
      const leases = await api.write('/ip/dhcp-server/lease/print');
      return { active, leases };
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/cards', async (req, res) => {
  try {
    const count = Math.min(Math.max(Number(req.body.count || 1), 1), 50);
    const prefix = req.body.prefix || 'c-';
    const profile = req.body.profile || 'default';
    const cards = [];

    await withRouter(req.body, async (api) => {
      for (let i = 0; i < count; i++) {
        const code = prefix + Math.floor(100000 + Math.random() * 900000);
        await api.write('/ip/hotspot/user/add', [
          '=name=' + code,
          '=password=' + code,
          '=profile=' + profile
        ]);
        cards.push({ code, profile });
      }
    });

    res.json({ cards });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Server running on port ' + PORT));
