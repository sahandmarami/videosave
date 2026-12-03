#!/usr/bin/env node
/**
 * ویدیوسَیو — دانلودر ویدیوی اینستاگرام و پینترست
 *
 * بک‌اند Node.js بدون هیچ وابستگی npm.
 * پیش‌نیاز روی سرور: yt-dlp (برای MP3 هم ffmpeg لازم است).
 *
 * متغیرهای محیطی:
 *   PORT            پورت اجرای سرور (پیش‌فرض 3000)
 *   YTDLP_PATH      مسیر فایل اجرایی yt-dlp (پیش‌فرض: yt-dlp در PATH)
 *   COOKIES_FILE    مسیر فایل cookies.txt برای اینستاگرام (اختیاری)
 *   COOKIES_CONTENT محتوای base64 شده cookies.txt (اختیاری؛ برای پلتفرم‌هایی که اجازه آپلود فایل ندارند)
 *   PROXY           پروکسی HTTP/SOCKS برای عبور از محدودیت IP سرور (اختیاری)
 */
'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PORT = parseInt(process.env.PORT || '3000', 10);
const YTDLP_PATH = process.env.YTDLP_PATH || 'yt-dlp';
const PUBLIC_DIR = path.join(__dirname, 'public');
const RESOLVE_TIMEOUT_MS = 90 * 1000;
const DOWNLOAD_TIMEOUT_MS = parseInt(process.env.DOWNLOAD_TIMEOUT_MS || '900000', 10);

// فقط این دامنه‌ها پذیرفته می‌شوند (جلوگیری از سوءاستفاده به‌عنوان پروکسی عمومی)
const ALLOWED_HOSTS = ['pinterest.com', 'pin.it', 'instagram.com', 'instagr.am'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

// ---------- کوکی‌ها ----------
// اگر COOKIES_CONTENT (base64 از cookies.txt) تنظیم شده باشد در فایل موقت نوشته می‌شود.
let cookiePath = process.env.COOKIES_FILE || '';
if (process.env.COOKIES_CONTENT) {
  try {
    cookiePath = path.join(os.tmpdir(), 'ytdlp-cookies.txt');
    fs.writeFileSync(cookiePath, Buffer.from(process.env.COOKIES_CONTENT, 'base64'), { mode: 0o600 });
    console.log('[cookies] COOKIES_CONTENT بارگذاری شد: ' + cookiePath);
  } catch (e) {
    console.error('[cookies] COOKIES_CONTENT قابل رمزگشایی نبود: ' + e.message);
    cookiePath = process.env.COOKIES_FILE || '';
  }
}

// ---------- ابزارهای کمکی ----------
function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function json(res, code, obj) {
  if (res.headersSent || res.writableEnded || res.destroyed) {
    try { res.end(); } catch { /* نادیده */ }
    return;
  }
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function validateUrl(raw) {
  if (typeof raw !== 'string') return null;
  let u;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const ok = ALLOWED_HOSTS.some((h) => host === h || host.endsWith('.' + h));
  return ok ? u.href : null;
}

function platformOf(hostname) {
  const h = String(hostname || '').toLowerCase();
  return h.includes('instagram') || h.endsWith('instagr.am') ? 'instagram' : 'pinterest';
}

function ytdlpArgs() {
  const args = ['--no-warnings', '--no-playlist', '--no-progress', '--socket-timeout', '20'];
  if (cookiePath && fs.existsSync(cookiePath)) args.push('--cookies', cookiePath);
  if (process.env.PROXY) args.push('--proxy', process.env.PROXY);
  return args;
}

function sanitizeFilename(name, fallback) {
  let s = String(name || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (s || fallback).slice(0, 120);
}

function pickThumb(info) {
  if (info.thumbnail) return info.thumbnail;
  const th = Array.isArray(info.thumbnails)
    ? info.thumbnails.slice().sort((a, b) => (b.preference || b.height || 0) - (a.preference || a.height || 0))
    : [];
  return th.length && th[0].url ? th[0].url : null;
}

// فقط فرمت‌های ویدیویی را نگه می‌داریم؛ ترجیح با فرمت‌هایی که صدا هم دارند (progressive).
// چون yt-dlp هنگام نوشتن روی stdout نمی‌تواند ویدیو و صدا را merge کند.
function mapFormats(info) {
  const list = Array.isArray(info.formats) ? info.formats : [];
  const out = [];
  for (const f of list) {
    if (!f || f.format_id == null) continue;
    if (f.protocol && /m3u8|dash|frag/i.test(String(f.protocol))) continue;
    if (f.vcodec === 'none') continue; // فقط فرمت‌های ویدیویی؛ کدک نامعلوم را قبول کن
    const hasAudio = f.acodec !== 'none'; // فقط «بدون‌صدا»ی صریح حذف می‌شود
    const rawH = f.height || parseInt(String(f.resolution || ''), 10) || 0;
    // برای ویدیوهای عمودی، برچسب کیفیت بر اساس عرض است (قرارداد رایج 720p)
    const height = f.width && rawH && rawH > f.width ? f.width : rawH;
    if (height && height < 144) continue;
    out.push({
      format_id: String(f.format_id),
      ext: f.ext || 'mp4',
      height,
      fps: f.fps || null,
      has_audio: hasAudio,
      filesize: f.filesize || f.filesize_approx || null,
      note: f.format_note || null,
    });
  }
  // حذف تکراری‌ها بر اساس ارتفاع (ترجیح: صدا دارد، حجم بیشتر)
  const byKey = new Map();
  for (const f of out.sort((a, b) => b.height - a.height)) {
    const key = f.height ? 'h' + f.height : 'id:' + f.format_id;
    const prev = byKey.get(key);
    if (!prev || (f.has_audio && !prev.has_audio) || ((f.filesize || 0) > (prev.filesize || 0))) {
      byKey.set(key, f);
    }
  }
  const final = [...byKey.values()];
  final.sort((a, b) => Number(b.has_audio) - Number(a.has_audio) || b.height - a.height);
  return final.slice(0, 10);
}

// ---------- POST /api/resolve : استخراج اطلاعات و لیست کیفیت‌ها ----------
function handleResolve(res, targetUrl) {
  let child;
  try {
    child = spawn(YTDLP_PATH, [...ytdlpArgs(), '-J', targetUrl], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    return json(res, 500, { ok: false, error: 'اجرای yt-dlp ممکن نشد: ' + e.message });
  }

  const chunks = [];
  let size = 0;
  let err = '';
  let finished = false;

  const finish = (customError) => {
    if (finished) return;
    finished = true;
    let info = null;
    try {
      info = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      info = null;
    }
    if (info && Array.isArray(info.formats)) {
      let platform = 'pinterest';
      try { platform = platformOf(new URL(targetUrl).hostname); } catch { /* پیش‌فرض می‌ماند */ }
      return json(res, 200, {
        ok: true,
        platform,
        id: info.id || null,
        title: sanitizeFilename(info.title || info.fulltitle || 'ویدیو', 'video'),
        thumbnail: pickThumb(info),
        duration: info.duration || null,
        uploader: info.uploader || info.channel || null,
        webpage_url: info.webpage_url || targetUrl,
        formats: mapFormats(info),
        extractor: info.extractor_key || null,
      });
    }
    const lastLine = (err || '').split('\n').filter(Boolean).pop() || '';
    const msg = customError || lastLine || 'اطلاعات ویدیو دریافت نشد.';
    return json(res, 422, { ok: false, error: String(msg).slice(-400) });
  };

  const timer = setTimeout(() => {
    child.kill('SIGKILL');
    finish('زمان دریافت اطلاعات به پایان رسید؛ سرور کند است یا پلتفرم پاسخ نمی‌دهد.');
  }, RESOLVE_TIMEOUT_MS);

  child.stdout.on('data', (c) => {
    size += c.length;
    if (size <= 26214400) chunks.push(c);
  });
  child.stderr.on('data', (c) => {
    err += c.toString();
    if (err.length > 8000) err = err.slice(-8000);
  });
  child.on('error', (e) => {
    clearTimeout(timer);
    finish('اجرای yt-dlp ممکن نشد: ' + e.message);
  });
  child.on('close', () => {
    clearTimeout(timer);
    finish();
  });
}

// ---------- GET /api/download : استریم فایل از طریق سرور ----------
// MP3 روی stdout قابل پس‌پردازش نیست، پس ابتدا در فایل موقت ساخته و بعد استریم می‌شود.
function streamAudio(req, res, targetUrl, base, argsPrefix) {
  const tmpId = 'videosave-' + process.pid + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const outTpl = path.join(os.tmpdir(), tmpId + '.%(ext)s');
  const args = [...argsPrefix, '-x', '--audio-format', 'mp3', '--audio-quality', '0', '-o', outTpl, targetUrl];

  let child;
  try {
    child = spawn(YTDLP_PATH, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    return json(res, 500, { ok: false, error: 'اجرای yt-dlp ممکن نشد: ' + e.message });
  }

  let err = '';
  child.stderr.on('data', (c) => {
    err += c.toString();
    if (err.length > 8000) err = err.slice(-8000);
  });

  const timer = setTimeout(() => child.kill('SIGKILL'), DOWNLOAD_TIMEOUT_MS);
  req.on('close', () => { if (!res.writableEnded) child.kill('SIGKILL'); });

  child.on('error', (e) => {
    clearTimeout(timer);
    if (!res.headersSent) json(res, 500, { ok: false, error: 'اجرای yt-dlp ممکن نشد: ' + e.message });
  });

  child.on('close', (code) => {
    clearTimeout(timer);
    const tail = err.split('\n').filter(Boolean).pop() || '';
    if (code !== 0) {
      return json(res, 422, { ok: false, error: (tail || 'تبدیل MP3 ناموفق بود.').slice(-400) });
    }
    let file = null;
    try {
      const candidates = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith(tmpId) && f.endsWith('.mp3'));
      if (candidates.length) file = path.join(os.tmpdir(), candidates[0]);
    } catch { /* جستجوی فایل ناموفق */ }
    if (!file) {
      return json(res, 422, { ok: false, error: (tail || 'فایل MP3 ساخته نشد؛ احتمالاً ffmpeg نصب نیست.').slice(-400) });
    }
    const asciiName = (base.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '') || 'audio') + '.mp3';
    const encodedName = encodeURIComponent(base + '.mp3');
    let stream;
    try {
      res.writeHead(200, {
        'Content-Type': 'audio/mpeg',
        'Content-Disposition': 'attachment; filename="' + asciiName + '"; filename*=UTF-8\'\'' + encodedName,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      stream = fs.createReadStream(file);
      stream.pipe(res);
    } catch {
      try { fs.unlinkSync(file); } catch { /* نادیده */ }
      return;
    }
    stream.on('error', () => {
      try { fs.unlinkSync(file); } catch { /* نادیده */ }
      res.end();
    });
    stream.on('end', () => {
      try { fs.unlinkSync(file); } catch { /* نادیده */ }
    });
    res.on('close', () => {
      try { fs.unlinkSync(file); } catch { /* نادیده */ }
    });
  });
}

function handleDownload(req, res, searchParams) {
  const targetUrl = validateUrl(searchParams.get('url'));
  if (!targetUrl) {
    return json(res, 400, { ok: false, error: 'لینک نامعتبر یا خارج از دامنه‌های مجاز است.' });
  }

  const formatId = (searchParams.get('format_id') || 'best').replace(/[^a-zA-Z0-9._+-]/g, '') || 'best';
  const base = sanitizeFilename(searchParams.get('filename') || 'video', 'video');
  const isAudio = formatId === 'audio';

  if (isAudio) {
    return streamAudio(req, res, targetUrl, base, ytdlpArgs());
  }

  const ext = (searchParams.get('ext') || 'mp4').replace(/[^a-z0-9]/gi, '') || 'mp4';

  const args = [...ytdlpArgs()];
  args.push('-f', formatId);
  args.push('-o', '-', targetUrl);

  let child;
  try {
    child = spawn(YTDLP_PATH, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    return json(res, 500, { ok: false, error: 'اجرای yt-dlp ممکن نشد: ' + e.message });
  }

  const asciiName = (base.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '') || 'video') + '.' + ext;
  const encodedName = encodeURIComponent(base + '.' + ext);
  const contentType = 'video/mp4';

  let sent = false;
  let err = '';
  const timer = setTimeout(() => child.kill('SIGKILL'), DOWNLOAD_TIMEOUT_MS);
  req.on('close', () => { if (!res.writableEnded) child.kill('SIGKILL'); });

  child.stderr.on('data', (c) => {
    err += c.toString();
    if (err.length > 8000) err = err.slice(-8000);
  });

  child.stdout.on('data', (c) => {
    if (sent) {
      try { res.write(c); } catch { child.kill('SIGKILL'); }
      return;
    }
    sent = true;
    try {
      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Disposition': 'attachment; filename="' + asciiName + '"; filename*=UTF-8\'\'' + encodedName,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.write(c);
    } catch {
      child.kill('SIGKILL');
    }
  });

  child.stdout.on('end', () => { if (sent) res.end(); });

  child.on('error', (e) => {
    clearTimeout(timer);
    if (!sent) json(res, 500, { ok: false, error: 'اجرای yt-dlp ممکن نشد: ' + e.message });
    else res.end();
  });

  child.on('close', (code) => {
    clearTimeout(timer);
    if (!sent) {
      const tail = err.split('\n').filter(Boolean).pop() || 'خطا در آماده‌سازی فایل.';
      json(res, code === 0 ? 502 : 422, { ok: false, error: tail.slice(-400) });
    } else {
      res.end();
    }
  });
}

// ---------- فایل‌های استاتیک فرانت‌اند ----------
function serveStatic(req, res, pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch {
    return json(res, 400, { ok: false, error: 'درخواست نامعتبر.' });
  }
  if (p === '/' || p === '') p = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, p));
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return json(res, 403, { ok: false, error: 'دسترسی ممنوع.' });
  }
  fs.readFile(filePath, (errRead, data) => {
    if (errRead) return json(res, 404, { ok: false, error: 'فایل پیدا نشد.' });
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

// ---------- سرور ----------
const server = http.createServer((req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  let url;
  try {
    url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  } catch {
    return json(res, 400, { ok: false, error: 'درخواست نامعتبر.' });
  }
  const p = url.pathname;

  if (p === '/api/health') {
    return json(res, 200, {
      ok: true,
      ytdlp: YTDLP_PATH,
      cookies: !!(cookiePath && fs.existsSync(cookiePath)),
      proxy: !!process.env.PROXY,
    });
  }

  if (p === '/api/resolve' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => {
      body += c;
      if (body.length > 10240) req.destroy();
    });
    req.on('end', () => {
      let payload = {};
      try { payload = JSON.parse(body || '{}'); } catch { payload = {}; }
      const target = validateUrl(payload.url);
      if (!target) {
        return json(res, 400, { ok: false, error: 'لینک نامعتبر است؛ فقط لینک اینستاگرام یا پینترست پذیرفته می‌شود.' });
      }
      handleResolve(res, target);
    });
    return;
  }

  if (p === '/api/download' && req.method === 'GET') {
    return handleDownload(req, res, url.searchParams);
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    return serveStatic(req, res, p);
  }

  return json(res, 405, { ok: false, error: 'متد مجاز نیست.' });
});

server.listen(PORT, () => {
  console.log('Videosave listening on port ' + PORT);

  // پاکسازی فایل‌های موقت MP3 نیمه‌کاره از اجرای قبلی
  try {
    const cutoff = Date.now() - 3600 * 1000;
    for (const f of fs.readdirSync(os.tmpdir())) {
      if (!f.startsWith('videosave-')) continue;
      const full = path.join(os.tmpdir(), f);
      try {
        if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full);
      } catch { /* نادیده */ }
    }
  } catch { /* نادیده */ }

  const probe = spawn(YTDLP_PATH, ['--version']);
  probe.on('error', () => {
    console.error('yt-dlp پیدا نشد! روی سرور نصبش کنید: pip3 install -U yt-dlp (راهنما در README)');
  });
  probe.stdout.on('data', (d) => console.log('yt-dlp version: ' + d.toString().trim()));
});
