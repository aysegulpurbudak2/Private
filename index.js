// index.js — tek dosya: arayüz + OpenAI kapısı + Google Sheet/Make log
const express = require("express");
const cors = require("cors");
// Node 18+'de fetch global; garanti için polyfill:
const fetch =
  global.fetch ||
  ((...args) => import("node-fetch").then(({ default: f }) => f(...args)));

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

// ── Secrets / ENV ───────────────────────────────────────────────────────────
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini"; // istersen Secrets'ta değiştir
const LOG_WEBHOOK_URL = process.env.LOG_WEBHOOK_URL || ""; // Make.com webhook (opsiyonel)
const PORT = process.env.PORT || 8000;

// İsteğe göre token sınırları
const MAX_OUT = 3000; // Responses API için (max_output_tokens)
const MAX_CHAT = 3000; // Chat Completions için (max_tokens)

// ── Yardımcılar ─────────────────────────────────────────────────────────────
function clampText(s, max = 5000) {
  if (!s) return "";
  return s.length > max ? s.slice(0, max) + " …[kısaltıldı]" : s;
}

function usesResponsesModel(model) {
  // Responses API kullanan aileler: gpt-5, gpt-4.1, 4o/omni “o” serileri vb.
  return /gpt-5|gpt-4\.1|o\d|o3|o4|omni/i.test(model);
}

async function sendLog(row) {
  if (!LOG_WEBHOOK_URL) return;
  try {
    await fetch(LOG_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(row),
    });
  } catch (_) {}
}

// Responses API için metni sağlam şekilde çıkar
function extractResponsesText(apiResp) {
  // 1) Kolay yol: varsa doğrudan output_text
  if (typeof apiResp?.output_text === "string" && apiResp.output_text.trim()) {
    return apiResp.output_text.trim();
  }
  // 2) Genel yol: output dizisini gez
  const out = apiResp?.output;
  if (Array.isArray(out)) {
    const chunks = [];
    for (const item of out) {
      // "assistant" mesaj içerikleri
      if (
        item?.type === "message" &&
        item?.role === "assistant" &&
        Array.isArray(item.content)
      ) {
        for (const c of item.content) {
          if (typeof c?.text === "string") chunks.push(c.text);
          else if (typeof c === "string") chunks.push(c);
          else if (c && c.type && c.text) chunks.push(c.text);
        }
      }
      // Bazı modeller doğrudan output_text item'ı döndürür
      if (item?.type === "output_text" && typeof item?.text === "string") {
        chunks.push(item.text);
      }
    }
    const joined = chunks.join("").trim();
    if (joined) return joined;
  }
  // 3) Hâlâ yoksa güvenli düşüş
  return "(yanıt yok)";
}

// ── Arayüz (Grup kaldırıldı; "Öğrenci Bölümü" zorunlu) ───────────────────────
app.get("/", (req, res) => {
  res.type("html").send(`
<!doctype html>
<html lang="tr"><meta charset="utf-8"><title>AI Sohbet</title>
<body style="font-family:system-ui;max-width:900px;margin:28px auto;line-height:1.5">
  <h1 style="margin:0 0 8px">AI Sohbet</h1>
  <p>Bu sayfada yazdıklarınız OpenAI API'ye <b>aynen</b> iletilir ve yanıt geri döner. Oturum kimliği tarayıcıda saklanır.</p>

  <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">
    <label>Öğrenci No/ID <span style="color:#c00">*</span>:
      <input id="uid" placeholder="123456" style="padding:6px;border:1px solid #ccc" />
    </label>
    <label>Öğrenci Bölümü <span style="color:#c00">*</span>:
      <input id="dept" placeholder="Bilgisayar Müh., TÖMER..." style="padding:6px;border:1px solid #ccc" />
    </label>
  </div>

  <div id="chat" style="border:1px solid #ddd;padding:12px;height:420px;overflow:auto;margin:14px 0;background:#fafafa"></div>
  <div style="display:flex;gap:8px">
    <input id="msg" style="flex:1;padding:10px;border:1px solid #ccc" placeholder="Mesajını yaz...">
    <button id="sendBtn" style="padding:10px 14px">Gönder</button>
  </div>

<script>
const chat = document.getElementById("chat");
const msg = document.getElementById("msg");
const uid = document.getElementById("uid");
const dept = document.getElementById("dept");
const btn = document.getElementById("sendBtn");

let messages = [];
let sessionId = localStorage.getItem("session_id");
if(!sessionId){
  sessionId = Date.now() + "-" + Math.random().toString(36).slice(2,8);
  localStorage.setItem("session_id", sessionId);
}

function add(role, text){
  const wrap = document.createElement("div");
  wrap.style.margin = "8px 0";
  wrap.innerHTML = "<b>"+(role==="user"?"Ben":"Asistan")+"</b>: " + String(text).replace(/</g,"&lt;");
  chat.appendChild(wrap); chat.scrollTop = chat.scrollHeight;
}

async function sendMsg(){
  const id = uid.value.trim();
  const d  = dept.value.trim();
  const text = msg.value.trim();

  if(!id){ alert("Lütfen Öğrenci ID giriniz"); return; }
  if(!d){ alert("Lütfen Öğrenci Bölümü giriniz"); return; }
  if(!text) return;

  add("user", text);
  messages.push({ role:"user", content:text });
  msg.value = ""; btn.disabled = true;

  try {
    const r = await fetch("/chat", {
      method:"POST",
      headers:{ "Content-Type":"application/json" },
      body: JSON.stringify({ userId:id, department:d, sessionId, messages })
    });
    const data = await r.json();
    add("assistant", data.reply || "(yanıt yok)");
    if(data.reply){ messages.push({ role:"assistant", content:data.reply }); }
  } catch(e) {
    add("assistant", "(sunucu hatası)");
  } finally {
    btn.disabled = false;
  }
}

btn.onclick = sendMsg;
msg.addEventListener("keydown", e => { if(e.key==="Enter" && !e.shiftKey){ sendMsg(); }});
</script>
</body></html>
  `);
});

// ── Chat kapısı: modele göre doğru endpoint ve parametreler ──────────────────
app.post("/chat", async (req, res) => {
  try {
    const { userId, sessionId, department, messages } = req.body || {};
    if (!OPENAI_API_KEY) {
      return res.json({ reply: "[OpenAI hata] API anahtarı yok" });
    }
    // Sunucu tarafı da zorunlu kontrol etsin:
    if (!userId || !department) {
      return res.json({
        reply: "[eksik bilgi] Öğrenci ID ve Öğrenci Bölümü zorunludur.",
      });
    }

    // --- OpenAI çağrısı (modele göre doğru endpoint + parametreler) ---
    const isResp = usesResponsesModel(MODEL);

    const apiUrl = isResp
      ? "https://api.openai.com/v1/responses"
      : "https://api.openai.com/v1/chat/completions";

    const payload = isResp
      ? {
          model: MODEL,
          // Responses API: 'input' kullanır; bazı modeller 'temperature' kabul etmez
          input: (messages || []).map((m) => ({
            role: m.role,
            content: m.content,
          })),
          max_output_tokens: MAX_OUT,
        }
      : {
          model: MODEL,
          messages,
          temperature: 0.7, // Chat Completions'ta serbest
          max_tokens: MAX_CHAT,
        };

    const apiResp = await fetch(apiUrl, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + OPENAI_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    }).then((r) => r.json());

    // Teşhis logu
    console.log("OpenAI raw response:", apiResp);
    if (apiResp?.error) {
      console.error("OpenAI error:", apiResp.error);
      return res.json({
        reply: "[OpenAI hata] " + (apiResp.error.message || "bilinmiyor"),
      });
    }

    const answer = isResp
      ? extractResponsesText(apiResp)
      : apiResp?.choices?.[0]?.message?.content || "(yanıt yok)";

    // — LOG: user & assistant satırlarını ayrı ayrı gönder (Bölüm dahil)
    if (LOG_WEBHOOK_URL) {
      const now = new Date().toISOString();
      const totalCount = (messages || []).length;
      const lastUserIdx = [...(messages || [])]
        .map((m) => m.role)
        .lastIndexOf("user");
      const lastUserMsg = lastUserIdx >= 0 ? messages[lastUserIdx].content : "";

      // a) User
      sendLog({
        t: now,
        userId,
        sid: sessionId || "",
        turn: totalCount,
        role: "user",
        text: clampText(lastUserMsg),
        department: department || "",
      });

      // b) Assistant
      sendLog({
        t: now,
        userId,
        sid: sessionId || "",
        turn: totalCount + 1,
        role: "assistant",
        text: clampText(answer),
        department: department || "",
      });
    }

    return res.json({ reply: answer });
  } catch (e) {
    console.error(e);
    res
      .status(500)
      .json({ reply: "[sunucu hatası] " + String(e?.message || e) });
  }
});

// ── Sunucu ───────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log("Hazır: http://localhost:" + PORT);
});
