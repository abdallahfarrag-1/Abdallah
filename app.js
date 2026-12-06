// اختبار سرعة الإنترنت — يعتمد على سيرفرات Cloudflare العامة (تدعم CORS)
const BASE = 'https://speed.cloudflare.com';
const $ = (id) => document.getElementById(id);
const el = { status: $('status'), value: $('value'), more: $('more'), up: $('up'),
             ping: $('ping'), toggle: $('toggle'), retry: $('retry') };

const setLoading = (n, on) => n.classList.toggle('loading', on);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const show = (n) => (n >= 100 ? Math.round(n) : n >= 10 ? n.toFixed(1) : n.toFixed(2));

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

async function measureLatency() {
  const times = [];
  for (let i = 0; i < 7; i++) {
    const t = performance.now();
    await fetch(`${BASE}/__down?bytes=0&r=${Math.random()}`, { cache: 'no-store' });
    times.push(performance.now() - t);
  }
  times.shift();
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)];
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

async function run() {
  document.body.className = 'running';
  el.retry.classList.add('hidden');
  el.toggle.classList.add('hidden');
  el.more.classList.add('hidden');
  el.toggle.textContent = 'عرض المزيد';
  el.up.textContent = '';
  el.ping.textContent = '';
  setLoading(el.up, true);
  setLoading(el.ping, true);
  el.value.textContent = '0';
  el.status.textContent = 'جاري قياس سرعة التحميل…';

  try {
    const down = await measureDownload((v) => (el.value.textContent = show(v)));
    el.value.textContent = show(down);
    el.status.textContent = 'سرعة الإنترنت لديك';
    document.body.className = 'done';
    el.toggle.classList.remove('hidden');
    el.retry.classList.remove('hidden');

    // باقي القياسات في الخلفية (تظهر عند الضغط على "عرض المزيد")
    el.ping.textContent = Math.round(await measureLatency());
    setLoading(el.ping, false);
    el.up.textContent = show(await measureUpload((v) => (el.up.textContent = show(v))));
    setLoading(el.up, false);
  } catch (err) {
    console.error(err);
    document.body.className = 'done';
    el.value.textContent = '—';
    [el.up, el.ping].forEach((n) => {
      if (n.classList.contains('loading')) { setLoading(n, false); n.textContent = '—'; }
    });
    el.status.textContent = 'تعذر إجراء الاختبار. تأكد من اتصالك وأعد المحاولة.';
    el.retry.classList.remove('hidden');
  }
}

el.toggle.addEventListener('click', () => {
  const hidden = el.more.classList.toggle('hidden');
  el.toggle.textContent = hidden ? 'عرض المزيد' : 'إخفاء';
});
el.retry.addEventListener('click', run);
run();
