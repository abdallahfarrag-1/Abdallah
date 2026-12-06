// اختبار سرعة الإنترنت — يعتمد على سيرفرات Cloudflare العامة (تدعم CORS)
const BASE = 'https://speed.cloudflare.com';
const $ = (id) => document.getElementById(id);
const el = { status: $('status'), value: $('value'), upload: $('upload'), uploadLabel: $('uploadLabel'),
             up: $('up'), upUnit: $('upUnit'), unit: $('unit'), retry: $('retry'), lang: $('lang') };

const setLoading = (n, on) => n.classList.toggle('loading', on);
// أقل من 1 ميجابت يتعرض بالكيلوبت
function setSpeed(numEl, unitEl, mbps) {
  const kbps = mbps < 1;
  numEl.textContent = kbps ? Math.round(mbps * 1000) : show(mbps);
  unitEl.textContent = kbps ? 'Kbps' : 'Mbps';
}
const show = (n) => (n >= 100 ? Math.round(n) : n >= 10 ? n.toFixed(1) : n.toFixed(2));

/* ---------- اللغات ---------- */
let state = 'measuring'; // measuring | result | error
let lang = LANGS.find((l) => l[0] === 'ar');

function detectLang() {
  try { const saved = localStorage.getItem('lang'); if (saved) return LANGS.find((l) => l[0] === saved); } catch (e) {}
  const alias = { en: 'en-US', zh: 'zh-CN', pt: 'pt-BR', es: 'es-ES', fr: 'fr-FR', no: 'nb', nn: 'nb', iw: 'he' };
  for (const code of navigator.languages || [navigator.language]) {
    const exact = LANGS.find((l) => l[0].toLowerCase() === String(code).toLowerCase());
    if (exact) return exact;
    const base = String(code).split('-')[0].toLowerCase();
    const hit = LANGS.find((l) => l[0] === alias[base]) || LANGS.find((l) => l[0].split('-')[0] === base);
    if (hit) return hit;
  }
  return lang;
}

function render() {
  const [code, , measuring, result, upload, retry, error] = lang;
  document.documentElement.lang = code;
  document.documentElement.dir = RTL_LANGS.includes(code) ? 'rtl' : 'ltr';
  el.status.textContent = { measuring, result, error }[state];
  el.uploadLabel.textContent = upload;
  el.retry.textContent = retry;
  el.lang.value = code;
}

LANGS.forEach(([code, name]) => el.lang.add(new Option(name, code)));
el.lang.addEventListener('change', () => {
  lang = LANGS.find((l) => l[0] === el.lang.value);
  try { localStorage.setItem('lang', lang[0]); } catch (e) {}
  render();
});

/* ---------- القياس ---------- */
// يحسب السرعة بعد فترة "إحماء" لتجاهل بداية الاتصال البطيئة
function makeMeter(warmMs) {
  const start = performance.now();
  let bytes = 0, warmAt = null, warmBytes = 0;
  return {
    add(n) { bytes += n; },
    elapsed() { return performance.now() - start; },
    mbps() {
      const now = performance.now();
      if (warmAt === null && now - start >= warmMs) { warmAt = now; warmBytes = bytes; }
      const bits = warmAt ? (bytes - warmBytes) * 8 : bytes * 8;
      const secs = (warmAt ? now - warmAt : now - start) / 1000;
      return secs > 0 ? bits / secs / 1e6 : 0;
    },
    total() { return bytes; },
  };
}

async function measureDownload(onTick, duration = 10000, streams = 4) {
  const ctrl = new AbortController();
  const meter = makeMeter(1500);
  const worker = async () => {
    while (!ctrl.signal.aborted) {
      try {
        const res = await fetch(`${BASE}/__down?bytes=50000000&r=${Math.random()}`,
          { cache: 'no-store', signal: ctrl.signal });
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          meter.add(value.length);
        }
      } catch (e) { if (ctrl.signal.aborted) return; throw e; }
    }
  };
  const jobs = Array.from({ length: streams }, worker);
  const timer = setInterval(() => {
    onTick(meter.mbps());
    if (meter.elapsed() >= duration) ctrl.abort();
  }, 250);
  await Promise.allSettled(jobs);
  clearInterval(timer);
  if (meter.total() === 0) throw new Error('download failed');
  return meter.mbps();
}

function makePayload(size = 4e6) {
  const buf = new Uint8Array(size);
  for (let i = 0; i < size; i += 65536) crypto.getRandomValues(buf.subarray(i, Math.min(i + 65536, size)));
  return new Blob([buf]);
}

async function measureUpload(onTick, duration = 8000, streams = 3) {
  const payload = makePayload();
  const meter = makeMeter(1200);
  const active = new Set();
  let stop = false;
  const worker = async () => {
    while (!stop) {
      await new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        let last = 0;
        active.add(xhr);
        xhr.upload.onprogress = (e) => { meter.add(e.loaded - last); last = e.loaded; };
        xhr.onloadend = () => { active.delete(xhr); resolve(); };
        xhr.open('POST', `${BASE}/__up`);
        xhr.send(payload);
      });
    }
  };
  const jobs = Array.from({ length: streams }, worker);
  const timer = setInterval(() => {
    onTick(meter.mbps());
    if (meter.elapsed() >= duration) { stop = true; active.forEach((x) => x.abort()); }
  }, 250);
  await Promise.allSettled(jobs);
  clearInterval(timer);
  if (meter.total() === 0) throw new Error('upload failed');
  return meter.mbps();
}

/* ---------- التشغيل ---------- */
let running = false;

async function run() {
  if (running) return;
  running = true;
  let downloaded = false;

  document.body.className = 'running';
  el.retry.classList.add('hidden');
  el.upload.classList.add('hidden');
  el.value.textContent = '0';
  el.unit.textContent = 'Mbps';
  el.upUnit.textContent = 'Mbps';
  el.up.textContent = '';
  setLoading(el.up, false);
  state = 'measuring';
  render();

  try {
    const down = await measureDownload((v) => setSpeed(el.value, el.unit, v));
    setSpeed(el.value, el.unit, down);
    downloaded = true;
    state = 'result';
    document.body.className = 'done';
    render();

    // الرفع يبدأ فوراً بعد ما التحميل يخلص
    el.upload.classList.remove('hidden');
    setLoading(el.up, true);
    setSpeed(el.up, el.upUnit, await measureUpload((v) => setSpeed(el.up, el.upUnit, v)));
  } catch (err) {
    console.error(err);
    document.body.className = 'done';
    if (downloaded) {
      el.up.textContent = '—';
    } else {
      el.value.textContent = '—';
      state = 'error';
      render();
    }
  } finally {
    setLoading(el.up, false);
    running = false;
    el.retry.classList.remove('hidden'); // الزر بيظهر بس بعد ما الاختبار كله يخلص
  }
}

el.retry.addEventListener('click', run);
lang = detectLang();
render();
run();
