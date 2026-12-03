'use strict';

const $ = (s) => document.querySelector(s);

const els = {
  form: $('#urlForm'),
  input: $('#urlInput'),
  paste: $('#pasteBtn'),
  fetch: $('#fetchBtn'),
  loader: $('#loader'),
  statusLine: $('#statusLine'),
  errorBox: $('#errorBox'),
  errorMsg: $('#errorMsg'),
  errorHint: $('#errorHint'),
  result: $('#result'),
  thumb: $('#thumb'),
  title: $('#videoTitle'),
  platformBadge: $('#platformBadge'),
  durationBadge: $('#durationBadge'),
  uploaderBadge: $('#uploaderBadge'),
  formatList: $('#formatList'),
  dlNote: $('#dlNote'),
  progressWrap: $('#progressWrap'),
  progressBar: $('#progressBar'),
  progressLabel: $('#progressLabel'),
  embedBox: $('#embedBox'),
  embedFrame: $('#embedFrame'),
  altBox: $('#altBox'),
  altList: $('#altList'),
  history: $('#history'),
  historyList: $('#historyList'),
  clearHistory: $('#clearHistory'),
  settingsBtn: $('#settingsBtn'),
  modal: $('#settingsModal'),
  apiBaseInput: $('#apiBaseInput'),
  healthStatus: $('#healthStatus'),
  testApiBtn: $('#testApiBtn'),
  saveApiBtn: $('#saveApiBtn'),
  closeModal: $('#closeModal'),
};

let API_BASE = (localStorage.getItem('api_base') || '').replace(/\/+$/, '');
els.apiBaseInput.value = API_BASE;

let currentUrl = '';
let currentTitle = 'video';
let busy = false;

const api = (p) => API_BASE + p;

// ---------- ابزارها ----------
function htmlUnescape(s) {
  const ta = document.createElement('textarea');
  ta.innerHTML = s;
  return ta.value;
}

function jsUnescape(s) {
  return s
    .replace(/\\u0026/g, '&')
    .replace(/\\u003F/g, '?')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&');
}

function parseInput(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const h = u.hostname.replace(/^www\.|^m\./, '');
  if (h.includes('instagram') || h.endsWith('instagr.am') || h.includes('ddinstagram')) {
    const m = u.pathname.match(/\/(reels?|p|tv)\/([A-Za-z0-9_-]+)/);
    if (m) return { platform: 'instagram', type: m[1].startsWith('reel') ? 'reel' : 'post', code: m[2] };
    return { platform: 'instagram' };
  }
  if (h === 'pin.it' || h.endsWith('.pin.it')) {
    const m = u.pathname.match(/^\/([A-Za-z0-9]+)/);
    if (m) return { platform: 'pinterest', short: m[1] };
    return { platform: 'pinterest' };
  }
  if (h.includes('pinterest')) {
    const m = u.pathname.match(/\/pin\/(\d{5,25})/);
    if (m) return { platform: 'pinterest', pinId: m[1] };
    return { platform: 'pinterest' };
  }
  return null;
}

function sizeLabel(bytes) {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return (mb / 1024).toFixed(2) + ' گیگابایت';
  if (mb >= 1) return mb.toFixed(1) + ' مگابایت';
  return Math.max(1, Math.round(bytes / 1024)) + ' کیلوبایت';
}

function fmtDur(sec) {
  const s = Math.round(sec);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function showError(msg, hint) {
  els.loader.hidden = true;
  els.result.hidden = true;
  els.errorBox.hidden = false;
  els.errorMsg.textContent = msg;
  if (hint) {
    els.errorHint.textContent = hint;
    els.errorHint.hidden = false;
  } else {
    els.errorHint.hidden = true;
  }
}

function showAlt(items) {
  const has = items && items.length;
  els.altBox.hidden = !has;
  if (has) {
    els.altList.hidden = false;
    els.altList.replaceChildren(...items.map((it) => {
    const a = document.createElement('a');
    a.className = 'alt-btn';
    a.href = it.url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = it.label;
    if (it.copy) {
      a.addEventListener('click', () => {
        navigator.clipboard.writeText(currentUrl).catch(() => {});
      });
    }
    return a;
  }));
  }
}

// ---------- تاریخچه ----------
const HKEY = 'videosave_history';

function loadHistory() {
  try { return JSON.parse(localStorage.getItem(HKEY)) || []; } catch { return []; }
}

function addHistory(entry) {
  const h = loadHistory().filter((x) => x.u !== entry.u);
  h.unshift(entry);
  localStorage.setItem(HKEY, JSON.stringify(h.slice(0, 6)));
  renderHistory();
}

function renderHistory() {
  const h = loadHistory();
  els.history.hidden = h.length === 0;
  els.historyList.replaceChildren(...h.map((item) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'history-chip';
    b.title = item.t || item.u;
    const plat = item.p === 'instagram' ? 'اینستاگرام' : 'پینترست';
    b.textContent = plat + ' · ' + String(item.t || item.u).slice(0, 30);
    b.onclick = () => {
      els.input.value = item.u;
      els.form.requestSubmit();
    };
    return b;
  }));
}

els.clearHistory.addEventListener('click', () => {
  localStorage.removeItem(HKEY);
  renderHistory();
});

// ---------- وضعیت مراحل ----------
function setStatus(text) {
  els.statusLine.textContent = text || '';
}

// ---------- حالت API (بک‌اند شخصی) ----------
async function resolveUrl(url) {
  els.result.hidden = true;
  els.errorBox.hidden = true;
  els.loader.hidden = false;
  setStatus('درخواست به بک‌اند شخصی…');

  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 90000);
  try {
    const res = await fetch(api('/api/resolve'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showError(data && data.error ? data.error : 'پاسخ نامعتبر از سرور.', 'بک‌اند خودتان را با yt-dlp به‌روز نگه دارید.');
      return null;
    }
    return data;
  } catch (e) {
    if (e.name === 'AbortError') {
      showError('زمان انتظار تمام شد.', 'اتصال به سرور کند بود؛ دوباره تلاش کنید یا آدرس بک‌اند را در تنظیمات بررسی کنید.');
    } else {
      showError('اتصال به بک‌اند برقرار نشد.', 'اگر فرانت‌اند را جدا میزبانی می‌کنید، آدرس سرور را در تنظیمات (چرخ‌دنده بالای صفحه) وارد کنید.');
    }
    return null;
  } finally {
    clearTimeout(t);
    els.loader.hidden = true;
  }
}

// ---------- حالت بدون سرور (GitHub Pages) ----------
// همان کاری که سایت‌های مشابه می‌کنند، فقط در مرورگر:
//   ۱) لینک کوتاه pin.it با سرویس unshorten باز می‌شود
//   ۲) صفحه پین / صفحه embed اینستاگرام از طریق چند پروکسی CORS موازی خوانده می‌شود
//   ۳) لینک مستقیم MP4 از داخل HTML استخراج و با نوار پیشرفت دانلود می‌شود
// نکته: cobalt از مرورگر قابل استفاده نیست (preflight CORS ندارد)؛ فقط بک‌اند شخصی.
const RAW_PROXIES = [
  { name: 'allorigins', wrap: (u) => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u) },
  { name: 'codetabs', wrap: (u) => 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(u) },
  { name: 'cors.eu.org', wrap: (u) => 'https://cors.eu.org/' + u },
  { name: 'cors.lol', wrap: (u) => 'https://api.cors.lol/?url=' + encodeURIComponent(u) },
  { name: 'cors-workers', wrap: (u) => 'https://test.cors.workers.dev/?' + u },
  { name: 'thingproxy', wrap: (u) => 'https://thingproxy.freeboard.io/fetch/' + u },
  { name: 'allorigins-json', wrap: (u) => 'https://api.allorigins.win/get?url=' + encodeURIComponent(u), json: true },
  { name: 'whateverorigin', wrap: (u) => 'https://whateverorigin.org/get?url=' + encodeURIComponent(u), json: true },
];

const FAST_PROXY_KEY = 'videosave_fast_proxy';

function rememberFastProxy(name) {
  if (name) localStorage.setItem(FAST_PROXY_KEY, name);
}

function fastProxy() {
  const n = localStorage.getItem(FAST_PROXY_KEY);
  if (!n) return null;
  return RAW_PROXIES.find((p) => p.name === n) || null;
}

// یک URL را از طریق همه پروکسی‌ها «موازی» می‌خواند؛ اولین پاسخ معتبر برنده است.
// اگر همه شکست خوردند، یک بار دیگر (پس از مکث کوتاه) از اول تلاش می‌کنیم؛
// چون ۵xx شدن لحظه‌ای این سرویس‌ها معمولاً چند ثانیه‌ای رفع می‌شود.
function raceProxiesOnce(target, validate, timeoutMs) {
  const t = timeoutMs || 32000;
  const order = [];
  const fp = fastProxy();
  if (fp) order.push(fp);
  order.push(...RAW_PROXIES.filter((p) => !fp || p.name !== fp.name));

  const tasks = order.map(async (p) => {
    setStatus('در حال دریافت از طریق سرویس‌های پروکسی (' + p.name + ' هم‌زمان)…');
    const r = await fetch(p.wrap(target), { signal: AbortSignal.timeout(t) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    let text = await r.text();
    if (p.json) {
      const j = JSON.parse(text);
      text = (j && typeof j.contents === 'string') ? j.contents : '';
    }
    if (!text || text.length < 400) throw new Error('پاسخ کوتاه');
    if (validate && !validate(text)) throw new Error('محتوای نامعتبر');
    rememberFastProxy(p.name);
    return text;
  });
  return Promise.any(tasks);
}

async function raceProxies(target, validate, timeoutMs) {
  try {
    return await raceProxiesOnce(target, validate, timeoutMs);
  } catch {
    await new Promise((r) => setTimeout(r, 2500));
    return raceProxiesOnce(target, validate, timeoutMs);
  }
}

// ---------- پینترست ----------
function pickBestPinVideo(urls) {
  const list = [...new Set(urls)]
    .map((u) => {
      const m = u.match(/_(\d{3,4})[wp]\.mp4/) || u.match(/_(\d{3,4})[wp]_/);
      return { url: u, q: m ? parseInt(m[1], 10) : 0 };
    })
    .filter((v) => v.url && !/_audio/.test(v.url) && /\.mp4($|\?)/.test(v.url));
  if (!list.length) return null;
  list.sort((a, b) => b.q - a.q);
  return list[0];
}

function metaFromHtml(html, prop) {
  const m = html.match(new RegExp('<meta[^>]+(?:property|name)="' + prop + '"[^>]+content="([^"]*)"')) ||
            html.match(new RegExp('<meta[^>]+content="([^"]*)"[^>]+(?:property|name)="' + prop + '"'));
  return m ? htmlUnescape(m[1]) : null;
}

// لینک کوتاه pin.it → شناسه کامل پین
async function resolvePinId(input) {
  if (input.pinId) return input.pinId;
  if (!input.short) return null;

  setStatus('بازکردن لینک کوتاه pin.it…');
  try {
    const r = await fetch('https://unshorten.me/s/https://pin.it/' + input.short, {
      signal: AbortSignal.timeout(15000),
    });
    if (r.ok) {
      const txt = await r.text();
      const m = txt.match(/pin\/(\d{5,25})/);
      if (m) return m[1];
    }
  } catch { /* از طریق پروکسی تلاش می‌کنیم */ }

  const text = await raceProxies(
    'https://api.pinterest.com/url_shortener/' + input.short + '/redirect/',
    (t) => /pin\/\d{5,25}/.test(t) || /v1\.pinimg\.com/.test(t),
    20000,
  ).catch(() => null);
  if (text) {
    const m = text.match(/pin\/(\d{5,25})/);
    if (m) return m[1];
  }
  return null;
}

async function pinterestScrape(pinId) {
  // فقط پاسخی می‌پذیریم که لینک MP4 واقعی دارد؛ واریانت‌های «دیوار لاگین» پینترست را دور می‌ریزیم.
  const html = await raceProxies(
    'https://www.pinterest.com/pin/' + pinId + '/',
    (t) => /v1\.pinimg\.com\/videos\/[^"\s\\<>]+\.mp4/.test(jsUnescape(t)),
  ).catch(() => null);
  if (!html) return null;
  const flat = jsUnescape(html);
  const videos = [...flat.matchAll(/https:\/\/v1\.pinimg\.com\/videos\/[^"\s\\<>]+\.mp4/g)].map((m) => m[0]);
  const best = pickBestPinVideo(videos);
  if (!best) return null;
  return {
    title: metaFromHtml(flat, 'og:title') || 'ویدیوی پینترست',
    thumb: metaFromHtml(flat, 'og:image'),
    videoUrl: best.url,
    height: best.q,
  };
}

async function pinterestPinResource(pinId) {
  const pinApi = 'https://www.pinterest.com/resource/PinResource/get/?data=' +
    encodeURIComponent(JSON.stringify({ options: { field_set_key: 'unauth_react_main_pin', id: pinId } }));
  // هدر PWS فقط توسط پروکسی‌هایی که هدر را فوروارد می‌کنند عبور می‌کند؛ بقیه رد می‌شوند.
  const text = await Promise.any(RAW_PROXIES.map(async (p) => {
    const r = await fetch(p.wrap(pinApi), {
      signal: AbortSignal.timeout(22000),
      headers: { Accept: 'application/json', 'X-Pinterest-PWS-Handler': 'www/[username].js' },
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const t = await r.text();
    const d = JSON.parse(t);
    if (!(d && d.resource_response && d.resource_response.data)) throw new Error('بدون داده');
    return t;
  })).catch(() => null);
  if (!text) return null;
  try {
    const d = JSON.parse(text);
    const data = (d && d.resource_response && d.resource_response.data) || null;
    if (!data) return null;
    const vl = (data.videos && data.videos.video_list) || {};
    const urls = Object.keys(vl).map((k) => vl[k] && vl[k].url).filter(Boolean);
    const best = pickBestPinVideo(urls);
    if (!best) return null;
    const imgs = data.images || {};
    let thumb = null;
    for (const k of Object.keys(imgs)) {
      const im = imgs[k] || {};
      if (im.url && (!thumb || (im.height || 0) > (thumb.h || 0))) thumb = { url: im.url, h: im.height || 0 };
    }
    return {
      title: data.title || data.grid_title || data.seo_title || 'ویدیوی پینترست',
      thumb: thumb && thumb.url,
      videoUrl: best.url,
      height: best.q,
    };
  } catch { return null; }
}

async function pinterestResolve(input) {
  const pinId = await resolvePinId(input);
  if (!pinId) return null;
  return (await pinterestScrape(pinId)) || (await pinterestPinResource(pinId));
}

// ---------- اینستاگرام ----------
function igExtractFromEmbed(html) {
  const flat = jsUnescape(html);
  let videoUrl = null;
  let m = flat.match(/"video_url"\s*:\s*"([^"]+)"/);
  if (m) videoUrl = m[1];
  if (!videoUrl) {
    m = flat.match(/"video_versions"\s*:\s*\[[\s\S]{0,400}?"url"\s*:\s*"([^"]+)"/);
    if (m) videoUrl = m[1];
  }
  if (!videoUrl) {
    m = flat.match(/og:video[^>]+content="([^"]+\.mp4[^"]*)"/);
    if (m) videoUrl = m[1];
  }
  if (!videoUrl) return null;
  return {
    videoUrl: htmlUnescape(videoUrl),
    title: (metaFromHtml(flat, 'og:title') || 'ویدیوی اینستاگرام').replace(/\s*[·—]\s*See Instagram.*$/i, '').trim() || 'ویدیوی اینستاگرام',
    thumb: metaFromHtml(flat, 'og:image'),
  };
}

async function instagramResolve(input, fullUrl) {
  if (!input.code) return null;
  const path = input.type === 'reel' ? 'reel' : 'p';

  // ۱) صفحه embed عمومی اینستاگرام (گاهی داده ویدیو داخلش هست)
  setStatus('خواندن صفحه اینستاگرام از طریق پروکسی‌ها…');
  const embed = await raceProxies(
    'https://www.instagram.com/' + path + '/' + input.code + '/embed/captioned/',
    (t) => /video_url|video_versions|og:video/.test(jsUnescape(t)),
    25000,
  ).catch(() => null);
  if (embed) {
    const got = igExtractFromEmbed(embed);
    if (got) return got;
  }

  // ۲) سرویس‌های og-proxy اینستاگرام
  for (const host of ['www.ddinstagram.com', 'www.kkinstagram.com']) {
    const html = await raceProxies(
      'https://' + host + '/' + path + '/' + input.code + '/',
      (t) => /og:video|video_url|playable_url/.test(jsUnescape(t)),
      20000,
    ).catch(() => null);
    if (!html) continue;
    const flat = jsUnescape(html);
    const m = flat.match(/og:video(?:\s*:\s*[a-z_]*url)?[^>]+content="([^"]+)"/) ||
              flat.match(/"(?:video_url|playable_url)"\s*:\s*"([^"]+)"/);
    if (m && m[1]) {
      return {
        videoUrl: htmlUnescape(m[1]),
        title: metaFromHtml(flat, 'og:title') || 'ویدیوی اینستاگرام',
        thumb: metaFromHtml(flat, 'og:image'),
      };
    }
  }
  return null;
}

// ---------- رزولوشن کلاینت ----------
async function clientResolve(url, input) {
  if (input.platform === 'pinterest') {
    return { pin: await pinterestResolve(input) };
  }
  return { ig: await instagramResolve(input, url) };
}

// ---------- دانلود از طریق پروکسی با نوار پیشرفت ----------
async function downloadBlob(mediaUrl, filename) {
  els.progressWrap.hidden = false;
  els.progressBar.style.width = '0%';
  els.progressLabel.textContent = 'شروع دانلود…';

  // اول پروکسی سریع (از تلاش‌های قبل)، بعد بقیه؛ آخرین تلاش مستقیم (اگر CDN روزی CORS داد)
  const fp = fastProxy();
  const chain = [];
  if (fp) chain.push(fp);
  chain.push(...RAW_PROXIES.filter((p) => !fp || p.name !== fp.name));
  chain.push({ name: 'مستقیم', wrap: (u) => u });

  for (const p of chain) {
    try {
      els.progressLabel.textContent = 'دانلود از طریق ' + p.name + '…';
      const r = await fetch(p.wrap(mediaUrl), { signal: AbortSignal.timeout(300000) });
      const ct = (r.headers.get('content-type') || '').toLowerCase();
      if (!r.ok || ct.includes('text/html')) continue; // پاسخ خطای پروکسی را به‌عنوان ویدیو ذخیره نکن
      const total = parseInt(r.headers.get('content-length') || '0', 10);
      if (!r.body) {
        const b = await r.blob();
        saveBlob(b, filename);
        return true;
      }
      const reader = r.body.getReader();
      const chunks = [];
      let loaded = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.length;
        const pct = total ? Math.min(99, Math.round((loaded / total) * 100)) : null;
        els.progressLabel.textContent = total
          ? 'در حال دانلود… ' + pct + '% (' + sizeLabel(loaded) + ')'
          : 'در حال دانلود… ' + sizeLabel(loaded);
        els.progressBar.style.width = pct ? pct + '%' : '50%';
      }
      saveBlob(new Blob(chunks, { type: 'video/mp4' }), filename);
      els.progressLabel.textContent = 'انجام شد ✓';
      els.progressBar.style.width = '100%';
      setTimeout(() => { els.progressWrap.hidden = true; }, 2500);
      return true;
    } catch { /* تلاش بعدی */ }
  }
  els.progressWrap.hidden = true;
  return false;
}

function saveBlob(blob, filename) {
  const o = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = o;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(o), 120000);
}

// ---------- رندر نتیجه ----------
const DL_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11m0 0l-4-4m4 4l4-4"/><path d="M5 20h14"/></svg>';

function buildRow(label, formatId, ext, filesize, hasAudio, audioFlag, opts) {
  const o = opts || {};
  const row = document.createElement('div');
  row.className = 'format-row';

  const left = document.createElement('div');
  const l1 = document.createElement('div');
  l1.className = 'q-label';
  l1.textContent = label;
  left.appendChild(l1);

  const meta = document.createElement('div');
  meta.className = 'q-meta';
  if (audioFlag || !hasAudio) {
    const flag = document.createElement('span');
    flag.className = 'audio-flag ' + (hasAudio ? 'yes' : 'no');
    flag.textContent = hasAudio ? 'صدا دارد' : 'بدون صدا';
    meta.appendChild(flag);
  }
  if (filesize) {
    const s = document.createElement('span');
    s.textContent = sizeLabel(filesize);
    meta.appendChild(s);
  }
  if (o.hint) {
    const h = document.createElement('span');
    h.textContent = o.hint;
    meta.appendChild(h);
  }
  left.appendChild(meta);

  if (o.disabled) {
    row.className = 'format-row disabled';
    row.appendChild(left);
    return row;
  }

  const a = document.createElement('a');
  a.className = 'dl-btn';
  a.innerHTML = DL_ICON + ' دانلود';
  a.setAttribute('download', (currentTitle || 'video') + '.' + ext);
  a.href = o.directUrl || downloadUrl(formatId, ext);

  if (o.directUrl) {
    a.addEventListener('click', async (e) => {
      e.preventDefault();
      if (busy) return;
      busy = true;
      const old = a.innerHTML;
      a.innerHTML = 'در حال آماده‌سازی…';
      const fname = (currentTitle.replace(/[\\/:*?"<>|#]+/g, ' ').trim() || 'video').slice(0, 60) + '.' + ext;
      const ok = await downloadBlob(o.directUrl, fname).catch(() => false);
      if (!ok) {
        a.innerHTML = old;
        window.open(o.directUrl, '_blank', 'noopener');
        els.dlNote.textContent = 'دانلود خودکار ممکن نشد؛ فایل در تب جدید باز شد — روی ویدیو کلیک راست و «Save video as…» بزنید.';
      } else {
        a.innerHTML = 'ذخیره شد ✓';
        setTimeout(() => { a.innerHTML = old; }, 3000);
      }
      busy = false;
    });
  }

  row.appendChild(left);
  row.appendChild(a);
  return row;
}

function renderFormats(data) {
  const rows = [];
  const best = (data.formats && data.formats[0]) || null;
  rows.push(buildRow('بهترین کیفیت (پیشنهادی)', 'best', best ? best.ext : 'mp4', best ? best.filesize : null, !best || best.has_audio, false));
  for (const f of (data.formats || [])) {
    const label = f.height ? f.height + 'p' : (f.note || 'فرمت ' + f.format_id);
    rows.push(buildRow(label, f.format_id, f.ext, f.filesize, f.has_audio, false));
  }
  rows.push(buildRow('MP3 — فقط صدا', 'audio', 'mp3', null, true, true));
  els.formatList.replaceChildren(...rows);
}

function downloadUrl(formatId, ext) {
  const sp = new URLSearchParams({
    url: currentUrl,
    format_id: formatId,
    filename: currentTitle,
    ext,
  });
  return api('/api/download') + '?' + sp.toString();
}

function renderClient(input, res) {
  const platform = input.platform;
  let title = '';
  let thumb = null;
  const rows = [];
  let sourceHint = '';

  if (res.pin) {
    title = res.pin.title || 'ویدیوی پینترست';
    thumb = res.pin.thumb;
    sourceHint = 'از CDN پینترست';
    rows.push(buildRow((res.pin.height ? res.pin.height + 'p — ' : 'ویدیو — ') + 'MP4 مستقیم', 'client-pin', 'mp4', null, true, false, {
      directUrl: res.pin.videoUrl,
      hint: sourceHint,
    }));
  } else if (res.ig) {
    title = res.ig.title || 'ویدیوی اینستاگرام';
    thumb = res.ig.thumb;
    sourceHint = 'از صفحه embed اینستاگرام';
    rows.push(buildRow('ویدیو — MP4', 'client-ig', 'mp4', null, true, false, {
      directUrl: res.ig.videoUrl,
      hint: sourceHint,
    }));
  } else {
    return false;
  }

  els.title.textContent = title;
  currentTitle = title;
  if (thumb) {
    els.thumb.src = thumb;
    els.thumb.hidden = false;
  } else {
    els.thumb.hidden = true;
  }
  els.platformBadge.textContent = platform === 'instagram' ? 'اینستاگرام' : 'پینترست';
  els.platformBadge.className = 'badge ' + (platform === 'instagram' ? 'instagram' : 'pinterest');
  els.durationBadge.hidden = true;
  els.uploaderBadge.hidden = true;

  const mp3Row = buildRow('MP3 — فقط صدا', 'client-audio', 'mp3', null, true, true, {
    disabled: true,
    hint: 'خروجی MP3 فقط با بک‌اند خودتان فعال می‌شود (تنظیمات / README)',
  });
  rows.push(mp3Row);
  els.formatList.replaceChildren(...rows);

  els.dlNote.textContent = 'دانلود خودکار با نوار پیشرفت از مرورگر شما انجام می‌شود؛ اگر ممکن نشد، ویدیو در تب جدید باز می‌شود تا با «Save video as» ذخیره کنید.';

  // پیش‌نمایش embed فقط برای اینستاگرام
  if (platform === 'instagram' && input.code) {
    els.embedFrame.src = 'https://www.instagram.com/' + (input.type === 'reel' ? 'reel' : 'p') + '/' + input.code + '/embed';
    els.embedBox.hidden = false;
  } else {
    els.embedBox.hidden = true;
    els.embedFrame.src = 'about:blank';
  }

  els.altBox.hidden = true;
  els.result.hidden = false;
  return true;
}

function render(data) {
  els.title.textContent = data.title || 'ویدیو';
  currentTitle = data.title || 'video';
  if (data.thumbnail) {
    els.thumb.src = data.thumbnail;
    els.thumb.hidden = false;
  } else {
    els.thumb.hidden = true;
  }

  els.platformBadge.textContent = data.platform === 'instagram' ? 'اینستاگرام' : 'پینترست';
  els.platformBadge.className = 'badge ' + (data.platform === 'instagram' ? 'instagram' : 'pinterest');

  if (data.duration) {
    els.durationBadge.textContent = 'مدت ' + fmtDur(data.duration);
    els.durationBadge.hidden = false;
  } else {
    els.durationBadge.hidden = true;
  }

  if (data.uploader) {
    els.uploaderBadge.textContent = '@' + data.uploader;
    els.uploaderBadge.hidden = false;
  } else {
    els.uploaderBadge.hidden = true;
  }

  renderFormats(data);
  els.dlNote.textContent = 'فایل از طریق سرورِ همین اپ استریم می‌شود؛ ویدیو روی سرور ذخیره نمی‌شود و نیازی به نرم‌افزار دیگر نیست.';
  els.embedBox.hidden = true;
  els.altBox.hidden = true;
  els.result.hidden = false;
}

// ---------- پیام خطا و راه‌های جایگزین ----------
function failWithAlternatives(input) {
  const items = [];
  let msg = 'پردازش لینک در مرورگر ناموفق بود.';
  let hint = 'سرویس‌های عمومی در دسترس نیستند یا محتوای لینک خصوصی است.';

  if (input.platform === 'instagram') {
    msg = 'دانلود مستقیم این ویدیوی اینستاگرام ممکن نشد.';
    hint = 'اینستاگرام ویدیو را فقط با کوکی لاگین به سرورها می‌دهد؛ سایت‌های دانلود مشابه هم سرور اختصاصی دارند. ویدیو را می‌توانید همین‌جا ببینید یا از سرویس‌های زیر استفاده کنید (لینک شما کپی شده):';
    items.push(
      { label: 'SnapInsta (سرویس تخصصی اینستاگرام)', url: 'https://snapinsta.app/', copy: true },
      { label: 'FastDL — دانلود ریلز اینستاگرام', url: 'https://fastdl.app/', copy: true },
      { label: 'IGram.World', url: 'https://igram.world/', copy: true },
    );
  } else {
    if (input.short) {
      msg = 'لینک کوتاه pin.it باز نشد.';
      hint = 'سرویس‌های بازکردن لینک کوتاه موقتاً در دسترس نیستند. روی دکمه زیر بزنید تا لینک کوتاه در تب جدید باز شود، سپس آدرس کامل pinterest.com/pin/… را از نوار آدرس کپی کنید و همین‌جا وارد کنید.';
      items.push({ label: 'بازکردن pin.it در تب جدید', url: 'https://pin.it/' + input.short });
    } else {
      hint = 'پروکسی‌ها موقتاً از دسترس خارج شده‌اند؛ چند لحظه بعد دوباره تلاش کنید یا از سرویس زیر استفاده کنید (لینک شما کپی شده):';
      items.push({ label: 'PinterestDownloader (سرویس تخصصی)', url: 'https://www.pinterestdownloader.com/', copy: true });
    }
    items.unshift({ label: 'تلاش دوباره', url: '#' });
  }
  navigator.clipboard.writeText(currentUrl).catch(() => {});
  if (input.platform === 'instagram' && input.code) {
    els.embedFrame.src = 'https://www.instagram.com/' + (input.type === 'reel' ? 'reel' : 'p') + '/' + input.code + '/embed';
    els.embedBox.hidden = false;
  }
  showError(msg, hint);
  showAlt(items);
}

// ---------- فرم ----------
els.form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy) return;
  const url = els.input.value.trim();
  const input = parseInput(url);
  if (!input || (!input.code && !input.pinId && !input.short && input.platform === 'instagram')) {
    showError('لطفاً لینک اینستاگرام یا پینترست وارد کنید.', 'مثال: https://www.instagram.com/reel/… یا https://www.pinterest.com/pin/… یا لینک کوتاه pin.it');
    return;
  }

  busy = true;
  els.fetch.disabled = true;
  els.fetch.textContent = 'در حال دریافت…';
  els.result.hidden = true;
  els.errorBox.hidden = true;
  els.altBox.hidden = true;
  els.embedBox.hidden = true;
  els.loader.hidden = false;
  currentUrl = url;

  try {
    if (API_BASE) {
      const data = await resolveUrl(url);
      if (data) {
        render(data);
        addHistory({ u: url, t: data.title, p: data.platform });
      }
    } else {
      const res = await clientResolve(url, input);
      const ok = res ? renderClient(input, res) : false;
      if (ok) {
        addHistory({ u: url, t: currentTitle, p: input.platform });
      } else {
        failWithAlternatives(input);
      }
    }
  } finally {
    busy = false;
    els.fetch.disabled = false;
    els.fetch.textContent = 'دریافت اطلاعات';
    els.loader.hidden = true;
    setStatus('');
  }
});

els.altList.addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (a && a.getAttribute('href') === '#') {
    e.preventDefault();
    els.form.requestSubmit();
  }
});

els.paste.addEventListener('click', async () => {
  try {
    const t = await navigator.clipboard.readText();
    if (t) {
      els.input.value = t.trim();
      els.form.requestSubmit();
    }
  } catch {
    els.input.focus();
  }
});

// ---------- تنظیمات ----------
els.settingsBtn.addEventListener('click', () => {
  els.apiBaseInput.value = API_BASE;
  els.healthStatus.hidden = true;
  els.modal.showModal();
});

els.closeModal.addEventListener('click', () => els.modal.close());

els.testApiBtn.addEventListener('click', async () => {
  const base = els.apiBaseInput.value.trim().replace(/\/+$/, '');
  els.healthStatus.hidden = false;
  els.healthStatus.textContent = 'در حال تست اتصال…';
  try {
    const r = await fetch(base + '/api/health', { signal: AbortSignal.timeout(8000) });
    const d = await r.json();
    els.healthStatus.textContent = d && d.ok
      ? 'اتصال برقرار است. کوکی اینستاگرام: ' + (d.cookies ? 'تنظیم شده' : 'تنظیم نشده')
      : 'پاسخ نامعتبر از سرور.';
  } catch {
    els.healthStatus.textContent = 'اتصال برقرار نشد؛ آدرس را بررسی کنید.';
  }
});

els.saveApiBtn.addEventListener('click', () => {
  API_BASE = els.apiBaseInput.value.trim().replace(/\/+$/, '');
  localStorage.setItem('api_base', API_BASE);
  els.modal.close();
});

renderHistory();
