'use strict';

const $ = (s) => document.querySelector(s);

const els = {
  form: $('#urlForm'),
  input: $('#urlInput'),
  paste: $('#pasteBtn'),
  fetch: $('#fetchBtn'),
  loader: $('#loader'),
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
function guessPlatform(url) {
  try {
    const h = new URL(url).hostname.replace(/^www\./, '');
    if (h.includes('instagram') || h.endsWith('instagr.am')) return 'instagram';
    if (h.includes('pinterest') || h === 'pin.it') return 'pinterest';
  } catch { /* لینک خراب */ }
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

const ERROR_MAP = [
  {
    re: /login|cookie|checkpoint|challenge|rate.?limit|429/i,
    fa: 'این پلتفرم اجازه دسترسی مستقیم نداد یا محدودیت موقت اعمال شده است.',
    hint: 'برای اینستاگرام معمولاً باید کوکی مرورگر را روی سرور تنظیم کنید — راهنمای بخش «کوکی اینستاگرام» در README را ببینید.',
  },
  {
    re: /unsupported|no video|not a video/i,
    fa: 'این لینک شامل ویدیو نیست یا پشتیبانی نمی‌شود.',
    hint: 'فقط لینک پین پینترست یا پست / ریلز / IGTV اینستاگرام پذیرفته می‌شود.',
  },
  {
    re: /private|removed|unavailable|not available|deleted/i,
    fa: 'ویدیو در دسترس نیست؛ احتمالاً حذف شده یا خصوصی است.',
    hint: '',
  },
  {
    re: /ffmpeg/i,
    fa: 'برای خروجی MP3 باید ffmpeg روی سرور نصب باشد.',
    hint: 'روی سرور: apt install ffmpeg یا در داکر از تصویر آماده‌ی این ریپو استفاده کنید.',
  },
  {
    re: /ENOENT|not found|spawn|command/i,
    fa: 'yt-dlp روی سرور نصب نیست یا در PATH در دسترس نیست.',
    hint: 'روی سرور اجرا کنید: pip3 install -U yt-dlp',
  },
];

function friendlyError(raw) {
  for (const m of ERROR_MAP) {
    if (m.re.test(raw || '')) return { msg: m.fa, hint: m.hint };
  }
  return { msg: raw || 'خطای ناشناخته‌ای رخ داد.', hint: '' };
}

function showError(msg, hint) {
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

function hideMessages() {
  els.errorBox.hidden = true;
  els.loader.hidden = true;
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

// ---------- حالت API (بک‌اند شخصی) ----------
async function resolveUrl(url) {
  els.result.hidden = true;
  els.errorBox.hidden = true;
  els.loader.hidden = false;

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
      const fe = friendlyError(data.error);
      showError(fe.msg, fe.hint);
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
// زنجیره تلاش: نمونه‌های عمومی Cobalt و سپس (فقط پینترست) API رسمی از طریق پروکسی‌های GET با CORS باز.
const COBALT_LIST = [
  'https://dwnld.nichind.dev/',
  'https://cobalt-backend.canine.tools/',
  'https://api.cobalt.tools/',
];

const GET_PROXY_LIST = [
  (u) => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u),
  (u) => 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(u),
  (u) => 'https://test.cors.workers.dev/?' + u,
  (u) => 'https://corsproxy.io/?url=' + encodeURIComponent(u),
];

async function cobaltResolve(url, mode) {
  for (const base of COBALT_LIST) {
    try {
      const r = await fetch(base, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, downloadMode: mode, filenameStyle: 'basic' }),
        signal: AbortSignal.timeout(45000),
      });
      let d = null;
      try { d = await r.json(); } catch { continue; }
      if (d && (d.status === 'tunnel' || d.status === 'redirect') && d.url) {
        return { url: d.url };
      }
    } catch { /* نمونه بعدی */ }
  }
  return null;
}

const PIN_ID_RE = /pin\/(\d{5,25})/;

async function pinResourceResolve(url) {
  const m = url.match(PIN_ID_RE);
  if (!m) return null;
  const pinId = m[1];
  const pinApi = 'https://www.pinterest.com/resource/PinResource/get/?data=' +
    encodeURIComponent(JSON.stringify({ options: { field_set_key: 'unauth_react_main_pin', id: pinId } }));
  // هدر PWS لازم است؛ فقط پروکسی‌هایی که هدرها را فوروارد می‌کنند موفق می‌شوند.
  for (const wrap of GET_PROXY_LIST) {
    try {
      const r = await fetch(wrap(pinApi), {
        signal: AbortSignal.timeout(45000),
        headers: { 'X-Pinterest-PWS-Handler': 'www/[username].js' },
      });
      if (!r.ok) continue;
      const d = await r.json();
      const data = (d && d.resource_response && d.resource_response.data) || (d && d.data) || null;
      if (!data) continue;
      const vl = (data.videos && data.videos.video_list) || {};
      let best = null;
      for (const k of Object.keys(vl)) {
        const v = vl[k] || {};
        if (!v.url || !/\.mp4($|\?)/.test(v.url)) continue; // فقط MP4 مستقیم؛ HLS به Blob تبدیل نمی‌شود
        const h = v.height || 0;
        if (!best || h > best.h) best = { url: v.url, h };
      }
      const imgs = data.images || {};
      let thumb = null;
      for (const k of Object.keys(imgs)) {
        const im = imgs[k] || {};
        if (im.url && (!thumb || (im.height || 0) > thumb.h)) thumb = { url: im.url, h: im.height || 0 };
      }
      if (best) {
        return {
          title: data.title || data.grid_title || data.seo_title || 'ویدیوی پینترست',
          thumb: thumb && thumb.url,
          videoUrl: best.url,
          height: best.h,
        };
      }
    } catch { /* پروکسی بعدی */ }
  }
  return null;
}

// رندر r.jina.ai (از IP خانگی معمولاً بدون احراز هویت کار می‌کند): صفحه پین را با جاوااسکریپت رندر می‌کند.
async function jinaResolve(url) {
  try {
    const r = await fetch('https://r.jina.ai/' + url, {
      signal: AbortSignal.timeout(60000),
      headers: { Accept: 'text/plain' },
    });
    if (!r.ok) return null;
    const text = await r.text();
    const vids = (text.match(/https:\/\/v1\.pinimg\.com\/videos\/[^"\s\\)]+\.mp4/g) || [])
      .filter((u2) => !/_audio/.test(u2));
    if (!vids.length) return null;
    const t = text.match(/^Title: (.+)$/m);
    return {
      title: t ? t[1] : 'ویدیوی پینترست',
      thumb: null,
      videoUrl: vids.sort((a2, b2) => b2.length - a2.length)[0],
      height: 0,
    };
  } catch {
    return null;
  }
}

async function clientResolve(url) {
  const viaCobalt = await cobaltResolve(url, 'auto');
  if (viaCobalt) return { cobalt: viaCobalt };
  if (guessPlatform(url) === 'pinterest') {
    const pin = (await pinResourceResolve(url)) || (await jinaResolve(url));
    if (pin) return { pin };
  }
  return null;
}

async function saveViaBlob(url, ext) {
  const r = await fetch(url, { signal: AbortSignal.timeout(600000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const b = await r.blob();
  const o = URL.createObjectURL(b);
  const a = document.createElement('a');
  a.href = o;
  a.download = (currentTitle.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'video') + '.' + ext;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(o), 60000);
}

// ---------- رندر نتیجه ----------
function downloadUrl(formatId, ext) {
  const sp = new URLSearchParams({
    url: currentUrl,
    format_id: formatId,
    filename: currentTitle,
    ext,
  });
  return api('/api/download') + '?' + sp.toString();
}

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
  a.setAttribute('download', currentTitle + '.' + ext);
  a.href = o.directUrl || downloadUrl(formatId, ext);

  if (o.directUrl && o.kind === 'blob') {
    a.addEventListener('click', async (e) => {
      e.preventDefault();
      if (busy) return;
      busy = true;
      const old = a.innerHTML;
      a.innerHTML = 'در حال آماده‌سازی…';
      try {
        await saveViaBlob(o.directUrl, ext);
        a.innerHTML = 'ذخیره شد';
        setTimeout(() => { a.innerHTML = old; }, 3000);
      } catch {
        a.innerHTML = old;
        window.open(o.directUrl, '_blank', 'noopener');
      }
      busy = false;
    });
  } else if (o.directUrl) {
    a.target = '_blank';
    a.rel = 'noopener';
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

function renderClient(url, res) {
  const platform = guessPlatform(url);
  let title = '';
  let thumb = null;
  let kind = 'open';

  const rows = [];
  if (res.cobalt) {
    title = platform === 'instagram' ? 'ویدیوی اینستاگرام' : 'ویدیوی پینترست';
    kind = platform === 'instagram' ? 'blob' : 'open';
    rows.push(buildRow('ویدیو (کیفیت اصلی)', 'client-video', 'mp4', null, true, false, {
      directUrl: res.cobalt.url,
      kind,
      hint: 'از سرویس عمومی Cobalt',
    }));
  } else if (res.pin) {
    title = res.pin.title || 'ویدیوی پینترست';
    thumb = res.pin.thumb;
    rows.push(buildRow((res.pin.height ? res.pin.height + 'p' : 'ویدیو') + ' — MP4 مستقیم', 'client-pin', 'mp4', null, true, false, {
      directUrl: res.pin.videoUrl,
      kind: 'open',
      hint: 'از API پینترست',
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

  els.dlNote.textContent = kind === 'blob'
    ? 'فایل مستقیماً از CDN در مرورگر شما دانلود می‌شود؛ روی سرور هیچ چیز ذخیره نمی‌شود.'
    : 'ویدیو در تب جدید باز می‌شود؛ برای ذخیره روی آن کلیک راست و «Save video as» بزنید.';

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
  els.result.hidden = false;
}

// ---------- فرم ----------
els.form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy) return;
  const url = els.input.value.trim();
  if (!guessPlatform(url)) {
    showError('لطفاً لینک اینستاگرام یا پینترست وارد کنید.', 'مثال: https://www.instagram.com/reel/… یا https://www.pinterest.com/pin/…');
    return;
  }
  busy = true;
  els.fetch.disabled = true;
  els.fetch.textContent = 'در حال دریافت…';

  try {
    if (API_BASE) {
      const data = await resolveUrl(url);
      if (data) {
        render(data);
        addHistory({ u: url, t: data.title, p: data.platform });
      }
    } else {
      const res = await clientResolve(url);
      const ok = res ? renderClient(url, res) : false;
      if (ok) {
        addHistory({ u: url, t: currentTitle, p: guessPlatform(url) });
      } else {
        showError(
          'پردازش لینک در مرورگر ناموفق بود.',
          'سرویس‌های عمومی در دسترس نیستند، لینک خصوصی است یا پلتفرم اجازه نداده است. برای پایداری کامل، بک‌اند رایگان Railway/Render را راه بیندازید و آدرسش را در تنظیمات (چرخ‌دنده) وارد کنید — راهنما در README.',
        );
      }
    }
  } finally {
    busy = false;
    els.fetch.disabled = false;
    els.fetch.textContent = 'دریافت اطلاعات';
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
