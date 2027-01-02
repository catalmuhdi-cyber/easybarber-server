"use strict";
/* EasyBarber Server — Müşteri + Berber HTML uygulamalarını bağlar.
   Çalıştırma: node server.js   (PORT ortam değişkeni desteklenir)
   Veri: data.json dosyasında saklanır. */
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const https = require("https");

const PORT = process.env.PORT || 3000;
const DB_FILE = process.env.DATA_FILE || path.join(__dirname, "data.json");
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "0000";

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 9); }
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(pw), salt, 64).toString("hex");
  return salt + ":" + hash;
}
function checkPassword(pw, stored) {
  if (!stored || !stored.includes(":")) return false;
  const [salt, hash] = stored.split(":");
  const test = crypto.scryptSync(String(pw), salt, 64).toString("hex");
  const a = Buffer.from(hash, "hex"), b = Buffer.from(test, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function seedServices() {
  return [
    { id: "svc-hair", name: { tr: "Saç kesimi", en: "Haircut", ar: "قص شعر" }, price: 300, dur: 45 },
    { id: "svc-beard", name: { tr: "Sakal", en: "Beard trim", ar: "تهذيب لحية" }, price: 150, dur: 30 },
    { id: "svc-both", name: { tr: "Saç + Sakal", en: "Hair + Beard", ar: "شعر + لحية" }, price: 400, dur: 60 },
    { id: "svc-kids", name: { tr: "Çocuk traşı", en: "Kids' haircut", ar: "قص شعر أطفال" }, price: 200, dur: 30 }
  ];
}
function seed() {
  return {
    shops: [
      { id: "shop1", name: { tr: "Berber 1", en: "Barber 1", ar: "حلاق 1" }, owner: "", phone: "905512349965",
        country: "TR", city: "İstanbul", district: "Kadıköy", address: "", lat: 40.9903, lng: 29.027,
        open: "09:00", close: "22:00", breakStart: "", breakEnd: "", slot: 30, cancelH: 2,
        chairs: 2, staff: 2, status: "active", blocked: [], services: seedServices(),
        passwordHash: hashPassword("0000") },
      { id: "shop2", name: { tr: "Berber 2", en: "Barber 2", ar: "حلاق 2" }, owner: "", phone: "",
        country: "TR", city: "İstanbul", district: "Üsküdar", address: "", lat: 41.0257, lng: 29.0153,
        open: "09:00", close: "20:00", breakStart: "", breakEnd: "", slot: 30, cancelH: 2,
        chairs: 1, staff: 1, status: "active", blocked: [], services: seedServices(),
        passwordHash: hashPassword("1234") }
    ],
    bookings: [], messages: [], reviews: [], complaints: [], sessions: {}
  };
}
let db;
try { db = JSON.parse(fs.readFileSync(DB_FILE, "utf8")); }
catch (e) { db = seed(); save(); }
function save() { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }
/* single-device sessions v2027-01-02h: legacy string sessions are reset once */
if (!db.sessions || typeof db.sessions !== "object" || Array.isArray(db.sessions)) db.sessions = {};
for (const k of Object.keys(db.sessions)) {
  const v = db.sessions[k];
  if (!v || typeof v !== "object" || !v.account || !v.role || !v.deviceId) delete db.sessions[k];
}
function publicShop(sh) { const c = Object.assign({}, sh); delete c.passwordHash; delete c.password; return c; }
function shopById(id) { return db.shops.find(s => s.id === id) || null; }
function minutes(t) { const p = String(t || "0:0").split(":"); return (+p[0]) * 60 + (+p[1] || 0); }
function capacityOk(booking) {
  const sh = shopById(booking.shopId); if (!sh) return false;
  const cap = Math.max(1, Math.min(sh.chairs || 1, sh.staff || sh.chairs || 1));
  const start = minutes(booking.time), end = start + (booking.dur || 30);
  let count = 0;
  for (const b of db.bookings) {
    if (b.shopId !== booking.shopId || b.date !== booking.date) continue;
    if (!["pending", "confirmed"].includes(b.status)) continue;
    if (b.id === booking.id) continue;
    const bs = minutes(b.time), be = bs + (b.dur || 30);
    if (start < be && bs < end) count++;
  }
  return count < cap;
}
function addMessage(m) {
  const msg = Object.assign({ id: uid(), date: Date.now(), readByBarber: false, readByCustomer: false }, m);
  db.messages.push(msg); return msg;
}
function deviceIdOf(req, body) {
  const v = (body && body.deviceId) || req.headers["x-device-id"] || "";
  return String(v).trim().slice(0, 128);
}
function bearer(req) { return (req.headers.authorization || "").replace(/^Bearer\s+/i, ""); }
/* One active session per account: a login on another device deletes the old one. */
function issueSession(account, role, deviceId) {
  for (const k of Object.keys(db.sessions))
    if (db.sessions[k].account === account) delete db.sessions[k];
  const token = role + "-" + crypto.randomBytes(32).toString("hex");
  db.sessions[token] = { account, role, deviceId, createdAt: Date.now() };
  save();
  return token;
}
function getSession(req, role) {
  const sess = db.sessions[bearer(req)];
  if (!sess || (role && sess.role !== role)) return null;
  if (!deviceIdOf(req) || sess.deviceId !== deviceIdOf(req)) return null;
  return sess;
}
function authShop(req) {
  const sess = getSession(req, "barber");
  return sess ? shopById(sess.account.replace(/^barber:/, "")) : null;
}
function normalizePhone(v) { return String(v || "").replace(/\D/g, ""); }
/* Customer reads/writes: a valid customer (same phone) or guest session on
   this device passes; a stale token, or no token while the account has an
   active session elsewhere, is rejected so the old device returns to login. */
function customerAccess(req, phone) {
  const account = "customer:" + normalizePhone(phone);
  const token = bearer(req);
  if (token) {
    const sess = getSession(req);
    if (!sess) return false;
    return sess.account === account || sess.role === "guest";
  }
  return !Object.values(db.sessions).some(x => x.account === account);
}
function invalidateAccount(account, exceptToken) {
  for (const k of Object.keys(db.sessions))
    if (db.sessions[k].account === account && k !== exceptToken) delete db.sessions[k];
}
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Device-Id",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS" });
  res.end(body);
}
function readBody(req) {
  return new Promise(resolve => {
    let data = "";
    req.on("data", c => { data += c;
      if (data.length > 2e6) { resolve({}); req.destroy(); } });
    req.on("end", () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { resolve({}); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  if (req.method === "OPTIONS") return send(res, 204, {});
  try {
    /* ---- statik uygulamalar ---- */
    if ((req.method === "GET" || req.method === "HEAD") &&
        (p === "/" || p === "/musteri" || p === "/berber" || p === "/admin" || p === "/app")) {
      if (p === "/") return send(res, 200, { ok: true, name: "EasyBarber Server",
        app: "/app", customer: "/musteri", barber: "/berber", admin: "/admin", health: "/health" });
      const name = p === "/" ? "index.html" : p === "/musteri" ? "musteri.html"
        : p === "/berber" ? "berber.html" : p === "/app" ? "easybarber.html" : "admin.html";
      let file = path.join(__dirname, "public", name);
      if (!fs.existsSync(file)) file = path.join(__dirname, name);
      if (fs.existsSync(file)) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache" });
        return res.end(req.method === "HEAD" ? undefined : fs.readFileSync(file));
      }
      return send(res, 404, { error: "not_found" });
    }

    /* ---- harita karoları (dosyadan açılan uygulamada da çalışsın diye) ---- */
    const tileMatch = p.match(/^\/tiles\/(\d+)\/(\d+)\/(\d+)\.png$/);
    if (req.method === "GET" && tileMatch) {
      const [, z, x, y] = tileMatch;
      const upstream = https.get("https://tile.openstreetmap.org/" + z + "/" + x + "/" + y + ".png",
        { headers: { "User-Agent": "EasyBarber/1.0" } }, up => {
          res.writeHead(up.statusCode || 502, { "Content-Type": "image/png",
            "Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*" });
          up.pipe(res);
        });
      upstream.on("error", () => send(res, 502, { error: "tile_error" }));
      return;
    }
    if (p === "/health") return send(res, 200, { ok: true, shops: db.shops.length, bookings: db.bookings.length });

    /* ---- oturumlar: hesap başına tek cihaz ---- */
    if (req.method === "POST" && p === "/customer/login") {
      const body = await readBody(req);
      const phone = normalizePhone(body.phone), deviceId = deviceIdOf(req, body);
      if (phone.length < 10) return send(res, 400, { error: "phone_required" });
      if (!deviceId) return send(res, 400, { error: "device_required" });
      const token = issueSession("customer:" + phone, "customer", deviceId);
      return send(res, 200, { token, phone });
    }
    if (req.method === "POST" && p === "/guest/login") {
      const body = await readBody(req);
      const deviceId = deviceIdOf(req, body);
      if (!deviceId) return send(res, 400, { error: "device_required" });
      const token = issueSession("guest:" + deviceId, "guest", deviceId);
      return send(res, 200, { token });
    }
    if (req.method === "GET" && p === "/session") {
      const sess = getSession(req);
      if (!sess) return send(res, 401, { error: "session_replaced" });
      return send(res, 200, { ok: true, role: sess.role, account: sess.account });
    }
    if (req.method === "POST" && p === "/logout") {
      if (getSession(req)) { delete db.sessions[bearer(req)]; save(); }
      return send(res, 200, { ok: true });
    }

    /* ---- müşteri ---- */
    if (req.method === "GET" && p === "/shops")
      return send(res, 200, { shops: db.shops.filter(s => s.status === "active").map(publicShop),
        reviews: db.reviews });
    if (req.method === "POST" && p === "/bookings") {
      const b = await readBody(req);
      const booking = Object.assign({}, b.booking || b);
      if (!booking.shopId || !booking.date || !booking.time || !booking.phone)
        return send(res, 400, { error: "missing_fields" });
      if (!customerAccess(req, booking.phone))
        return send(res, 401, { error: "session_replaced" });
      booking.id = booking.id || uid();
      booking.status = booking.status || "pending";
      booking.created = booking.created || Date.now();
      if (!capacityOk(booking)) return send(res, 409, { error: "slot_full" });
      db.bookings.push(booking);
      addMessage({ bookingId: booking.id, shopId: booking.shopId, from: "customer",
        phone: booking.phone, text: "Yeni randevu isteği: " + booking.date + " " + booking.time });
      save(); return send(res, 201, { booking });
    }
    if (req.method === "GET" && p === "/customers/me/bookings") {
      const phone = url.searchParams.get("phone") || "";
      if (!customerAccess(req, phone)) return send(res, 401, { error: "session_replaced" });
      return send(res, 200, { bookings: db.bookings.filter(b => b.phone === phone) });
    }
    const cancelMatch = p.match(/^\/bookings\/([^/]+)\/cancel$/);
    if (req.method === "POST" && cancelMatch) {
      const b = db.bookings.find(x => x.id === decodeURIComponent(cancelMatch[1]));
      if (!b) return send(res, 404, { error: "not_found" });
      if (!customerAccess(req, b.phone)) return send(res, 401, { error: "session_replaced" });
      b.status = "cancelled";
      addMessage({ bookingId: b.id, shopId: b.shopId, from: "customer", phone: b.phone,
        text: "Randevu iptal edildi: " + b.date + " " + b.time });
      save(); return send(res, 200, { booking: b });
    }

    /* ---- mesajlar (iki taraf) ---- */
    if (req.method === "GET" && p === "/messages") {
      const sh = authShop(req);
      if (sh) return send(res, 200, { messages: db.messages.filter(m => m.shopId === sh.id) });
      const phone = url.searchParams.get("phone") || "";
      if (!customerAccess(req, phone)) return send(res, 401, { error: "session_replaced" });
      const mine = new Set(db.bookings.filter(b => b.phone === phone).map(b => b.id));
      return send(res, 200, { messages: db.messages.filter(m => mine.has(m.bookingId) || m.phone === phone) });
    }
    if (req.method === "POST" && p === "/messages") {
      const m = await readBody(req);
      const sh = authShop(req);
      const booking = db.bookings.find(b => b.id === m.bookingId);
      if (!sh && !(m.phone || (booking && booking.phone)))
        return send(res, 400, { error: "phone_required" });
      if (!sh && !customerAccess(req, m.phone || (booking && booking.phone) || ""))
        return send(res, 401, { error: "session_replaced" });
      const msg = addMessage({ bookingId: m.bookingId || "", shopId: m.shopId || (booking && booking.shopId) || (sh && sh.id) || "",
        from: sh ? "barber" : (m.from || "customer"), phone: m.phone || (booking && booking.phone) || "",
        text: String(m.text || "") });
      save(); return send(res, 201, { message: msg });
    }

    /* ---- berber ---- */
    if (req.method === "POST" && p === "/barber/login") {
      const body = await readBody(req);
      const { shopId, password } = body;
      const sh = shopById(shopId);
      if (!sh || !checkPassword(password, sh.passwordHash))
        return send(res, 401, { error: "wrong_password" });
      const deviceId = deviceIdOf(req, body);
      if (!deviceId) return send(res, 400, { error: "device_required" });
      const token = issueSession("barber:" + sh.id, "barber", deviceId);
      return send(res, 200, { token, shop: publicShop(sh) });
    }
    if (req.method === "POST" && p === "/barber/register") {
      const body = await readBody(req);
      const sh = Object.assign({}, body.shop || body);
      if (!sh.phone) return send(res, 400, { error: "phone_required" });
      if (!sh.password || String(sh.password).length < 4)
        return send(res, 400, { error: "password_required" });
      const deviceId = deviceIdOf(req, body);
      if (!deviceId) return send(res, 400, { error: "device_required" });
      sh.id = sh.id && !shopById(sh.id) ? sh.id : uid();
      sh.status = "active";
      sh.services = sh.services && sh.services.length ? sh.services : seedServices();
      sh.blocked = sh.blocked || [];
      sh.passwordHash = hashPassword(sh.password);
      delete sh.password;
      db.shops.push(sh);
      const token = issueSession("barber:" + sh.id, "barber", deviceId);
      return send(res, 201, { token, shop: publicShop(sh) });
    }
    if (p.startsWith("/barber/")) {
      const sh = authShop(req);
      if (!sh) return send(res, 401, { error: "login_required" });
      if (req.method === "GET" && p === "/barber/shop")
        return send(res, 200, { shop: publicShop(sh) });
      if (req.method === "GET" && p === "/barber/bookings")
        return send(res, 200, { bookings: db.bookings.filter(b => b.shopId === sh.id) });
      if (req.method === "POST" && p === "/barber/bookings") {
        const body = await readBody(req);
        const booking = Object.assign({}, body.booking || body, { shopId: sh.id });
        booking.id = booking.id || uid();
        booking.status = booking.status || "confirmed";
        booking.created = booking.created || Date.now();
        if (!capacityOk(booking)) return send(res, 409, { error: "slot_full" });
        db.bookings.push(booking); save();
        return send(res, 201, { booking });
      }
      if (req.method === "PUT" && p === "/barber/services") {
        const body = await readBody(req);
        if (Array.isArray(body.services)) sh.services = body.services;
        save(); return send(res, 200, { shop: publicShop(sh) });
      }
      if (req.method === "PUT" && p === "/barber/hours") {
        const body = await readBody(req);
        ["open","close","breakStart","breakEnd","slot","cancelH","blocked"].forEach(k => {
          if (body[k] !== undefined) sh[k] = body[k];
        });
        save(); return send(res, 200, { shop: publicShop(sh) });
      }
      if (req.method === "PUT" && p === "/barber/shop") {
        const body = await readBody(req);
        const upd = body.shop || body;
        if (upd.password && String(upd.password).length < 4)
          return send(res, 400, { error: "password_required" });
        Object.keys(upd).forEach(k => {
          if (k !== "id" && k !== "passwordHash" && k !== "password") sh[k] = upd[k];
        });
        if (upd.password) { sh.passwordHash = hashPassword(upd.password);
          invalidateAccount("barber:" + sh.id, bearer(req)); }
        save(); return send(res, 200, { shop: publicShop(sh) });
      }
    }
    const actionMatch = p.match(/^\/bookings\/([^/]+)\/(approve|reject|complete|no-show)$/);
    if (req.method === "POST" && actionMatch) {
      const sh = authShop(req);
      if (!sh) return send(res, 401, { error: "login_required" });
      const b = db.bookings.find(x => x.id === decodeURIComponent(actionMatch[1]));
      if (!b || b.shopId !== sh.id) return send(res, 404, { error: "not_found" });
      const map = { approve: "confirmed", reject: "rejected", complete: "completed", "no-show": "no-show" };
      b.status = map[actionMatch[2]];
      const texts = { confirmed: "Randevunuz onaylandı. Sizi bekliyoruz!",
        rejected: "Üzgünüz, bu saat dolu. Başka bir saat seçebilir misiniz?",
        completed: "Randevunuz tamamlandı. Teşekkürler!", "no-show": "Randevunuza gelmediniz." };
      addMessage({ bookingId: b.id, shopId: sh.id, from: "barber", phone: b.phone, text: texts[b.status] });
      save(); return send(res, 200, { booking: b });
    }

    /* ---- yönetici ---- */
    if (req.method === "POST" && p === "/admin/login") {
      const body = await readBody(req);
      if (String(body.password) !== ADMIN_PASSWORD) return send(res, 401, { error: "wrong_password" });
      const deviceId = deviceIdOf(req, body);
      if (!deviceId) return send(res, 400, { error: "device_required" });
      const token = issueSession("admin", "admin", deviceId);
      return send(res, 200, { token });
    }
    if (p.startsWith("/admin/")) {
      if (!getSession(req, "admin")) return send(res, 401, { error: "session_replaced" });
      if (req.method === "GET" && p === "/admin/overview")
        return send(res, 200, { shops: db.shops.map(publicShop), bookings: db.bookings,
          messages: db.messages, reviews: db.reviews, complaints: db.complaints });
      const st = p.match(/^\/admin\/shops\/([^/]+)\/(approve|suspend|password)$/);
      if (req.method === "POST" && st) {
        const sh = shopById(decodeURIComponent(st[1]));
        if (!sh) return send(res, 404, { error: "not_found" });
        if (st[2] === "password") {
          const body = await readBody(req);
          if (!body.password || String(body.password).length < 4)
            return send(res, 400, { error: "password_required" });
          sh.passwordHash = hashPassword(body.password);
          invalidateAccount("barber:" + sh.id);
        } else sh.status = st[2] === "approve" ? "active" : "suspended";
        save(); return send(res, 200, { shop: publicShop(sh) });
      }
    }
    return send(res, 404, { error: "not_found" });
  } catch (e) {
    return send(res, 500, { error: "server_error" });
  }
});
server.listen(PORT, () => console.log("EasyBarber Server çalışıyor: http://localhost:" + PORT));
