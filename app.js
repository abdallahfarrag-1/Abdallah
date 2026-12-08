// اختبار سرعة الإنترنت — يعتمد على سيرفرات Cloudflare العامة (تدعم CORS)
const BASE = 'https://speed.cloudflare.com';
const $ = (id) => document.getElementById(id);
const el = { status: $('status'), value: $('value'), upload: $('upload'), uploadLabel: $('uploadLabel'),
             dl: $('dl'), dlText: $('dlText'), up: $('up'), upUnit: $('upUnit'), unit: $('unit'), retry: $('retry'), retryText: $('retryText'), progress: $('progress'), bar: $('bar'), langBox: $('langBox'), langBtn: $('langBtn'), langName: $('langName'), langList: $('langList') };

const setLoading = (n, on) => n.classList.toggle('loading', on);
// أقل من 1 ميجابت يتعرض بالكيلوبت
function setSpeed(numEl, unitEl, mbps) {
  const kbps = mbps < 1;
  numEl.textContent = kbps ? Math.round(mbps * 1000) : show(mbps);
  unitEl.textContent = kbps ? 'Kbps' : 'Mbps';
}
function setProgress(p, instant) {
  el.bar.style.transition = instant ? 'none' : '';
  el.bar.style.transform = `scaleX(${p})`;
}
const show = (n) => n.toFixed(1);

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
  const [code, , download, result, upload, retry, error] = lang;
  document.documentElement.lang = code;
  document.documentElement.dir = RTL_LANGS.includes(code) ? 'rtl' : 'ltr';
  el.status.textContent = { measuring: result, result, error }[state];
  el.dlText.textContent = `(${download})`;
  el.dl.classList.toggle('hidden', state === 'error');
  el.uploadLabel.textContent = upload;
  el.retryText.textContent = retry;
  el.langName.textContent = lang[1];
  el.langList.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', b.dataset.code === code));
}

LANGS.forEach(([code, name]) => {
  const li = document.createElement('li');
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('role', 'option');
  b.dataset.code = code;
  b.textContent = name;
  li.append(b);
  el.langList.append(li);
});

function setMenu(open) {
  el.langList.classList.toggle('hidden', !open);
  el.langBox.classList.toggle('open', open);
  el.langBtn.setAttribute('aria-expanded', open);
  if (open) el.langList.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}
el.langBtn.addEventListener('click', (e) => { e.stopPropagation(); setMenu(el.langList.classList.contains('hidden')); });
el.langList.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  lang = LANGS.find((l) => l[0] === b.dataset.code);
  try { localStorage.setItem('lang', lang[0]); } catch (err) {}
  render();
  setMenu(false);
  el.langBtn.focus();
});
document.addEventListener('click', () => setMenu(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });

/* ---------- القياس ---------- */
// live(): متوسط آخر ثانيتين + تنعيم، فالرقم بيتحرك بهدوء بدل ما يقفز.
// mbps(): المتوسط بعد فترة "إحماء"، وهو الرقم النهائي.
function makeMeter(warmMs, windowMs = 2000) {
  const start = performance.now();
  let bytes = 0, warmAt = null, warmBytes = 0, smooth = null;
  const samples = [[start, 0]];
  return {
    add(n) { bytes += n; },
    elapsed() { return performance.now() - start; },
    live() {
      const now = performance.now();
      if (warmAt === null && now - start >= warmMs) { warmAt = now; warmBytes = bytes; }
      samples.push([now, bytes]);
      while (samples.length > 2 && now - samples[1][0] >= windowMs) samples.shift();
      const [t0, b0] = samples[0];
      const raw = now > t0 ? ((bytes - b0) * 8) / ((now - t0) / 1000) / 1e6 : 0;
      smooth = smooth === null ? raw : smooth + (raw - smooth) * 0.25;
      return smooth;
    },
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
    onTick(meter.live(), Math.min(meter.elapsed() / duration, 1));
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
    onTick(meter.live(), Math.min(meter.elapsed() / duration, 1));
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
  document.title = 'Speed Test';
  el.progress.classList.remove('done');
  setProgress(0, true);
  setLoading(el.dl, true);
  render();

  try {
    const down = await measureDownload((v, p) => { setSpeed(el.value, el.unit, v); setProgress(p * 0.5); });
    setSpeed(el.value, el.unit, down);
    downloaded = true;
    setLoading(el.dl, false);
    setProgress(0.5);
    document.title = `${el.value.textContent} ${el.unit.textContent} · Speed Test`;
    state = 'result';
    document.body.className = 'done';
    render();

    // الرفع يبدأ فوراً بعد ما التحميل يخلص
    el.upload.classList.remove('hidden');
    setLoading(el.up, true);
    setSpeed(el.up, el.upUnit, await measureUpload((v, p) => { setSpeed(el.up, el.upUnit, v); setProgress(0.5 + p * 0.5); }));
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
    setProgress(1);
    setTimeout(() => el.progress.classList.add('done'), 400);
    if (downloaded && navigator.vibrate) navigator.vibrate(20);
    setLoading(el.dl, false);
    setLoading(el.up, false);
    running = false;
    el.retry.classList.remove('hidden'); // الزر بيظهر بس بعد ما الاختبار كله يخلص
  }
}

el.retry.addEventListener('click', run);
lang = detectLang();
render();
run();
