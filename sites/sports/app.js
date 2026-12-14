(() => {
  'use strict';

  const API = 'https://firestore.googleapis.com/v1/projects/tigrigna-heritage-hub/databases/(default)/documents/apps/sports/articles?pageSize=40&orderBy=publishedAt%20desc';
  const CACHE_KEY = 'leon_wire_v2';
  const CACHE_TTL = 300000;

  const FALLBACK = [
    {
      id: 'fb1',
      type: 'MATCH',
      tag: 'PL',
      src: 'football-data.org',
      publishedAt: new Date().toISOString(),
      tiTitle: 'ኣርሰናል ኣብ ፕሪምየር ሊግ ንቸልሲ 2-1 ስዒራታ',
      tiSummary: 'ኣርሰናል ኣብ ሜዳኣ ንቸልሲ 2-1 ብምስዓር 3 ነጥቢ ሓፊሳ።\nቡካዮ ሳካን ጋብሪኤል ማርቲነሊን ንኣርሰናል ሽቶታት ኣመዝጊቦም።',
      enTitle: 'Premier League: Arsenal beat Chelsea 2-1',
      enSummary: 'Arsenal beat Chelsea 2-1 in the Premier League to collect three points.\nBukayo Saka and Gabriel Martinelli scored for Arsenal.',
      url: 'https://www.football-data.org/',
    },
    {
      id: 'fb2',
      type: 'NEWS',
      tag: 'BBC',
      src: 'BBC Sport Football',
      publishedAt: new Date(Date.now() - 1800000).toISOString(),
      tiTitle: 'ምድላዋት ሻምፕዮንስ ሊግ ኤውሮጳ ይቕጽል ኣሎ',
      tiSummary: 'ክለባት ኤውሮጳ ንዝመጽእ ዙር ሻምፕዮንስ ሊግ ልምምዳተን ኣሐይለን ኣለዋ።\nዝርዝር ጸብጻባት ጸወታ ድሕሪ ቀጻሊ ምሕዳስ ኣብዚ ክቐርብ እዩ።',
      enTitle: 'Champions League clubs step up preparations',
      enSummary: 'European clubs have stepped up training ahead of the next Champions League round.\nLive match wires update automatically on the next sync.',
      url: 'https://www.bbc.com/sport/football',
    },
  ];

  const S = { lang: 'ti', filter: 'ALL', items: [], openId: null, itemLang: {} };
  const $ = (id) => document.getElementById(id);

  function fv(f, k) {
    const v = f && f[k];
    if (!v) return '';
    if (v.stringValue !== undefined) return v.stringValue;
    if (v.timestampValue !== undefined) return v.timestampValue;
    if (v.arrayValue && Array.isArray(v.arrayValue.values)) {
      return v.arrayValue.values.map((x) => x.stringValue || '').filter(Boolean).join('\n');
    }
    return '';
  }

  function inferTag(src, type) {
    if (type === 'MATCH') return 'MATCH';
    const s = String(src || '').toLowerCase();
    if (s.includes('bbc')) return 'BBC';
    if (s.includes('guardian')) return 'GDN';
    if (s.includes('sky')) return 'SKY';
    if (s.includes('uefa')) return 'UEFA';
    if (s.includes('espn')) return 'ESPN';
    if (s.includes('france 24')) return 'F24';
    if (s.includes('italia')) return 'ITA';
    if (s.includes('transfermarkt')) return 'TMKT';
    return 'NEWS';
  }

  function decodeDoc(doc) {
    const f = doc && doc.fields;
    if (!f) return null;
    const legacyCat = fv(f, 'category').toLowerCase();
    if (legacyCat && legacyCat !== 'football') return null;

    const rawType = fv(f, 'type').toUpperCase();
    const srcType = fv(f, 'sourceType').toLowerCase();
    const type = rawType === 'MATCH' || srcType === 'football-data' ? 'MATCH' : 'NEWS';
    const src = fv(f, 'src') || fv(f, 'sourceName') || 'Football Wire';
    const tag = fv(f, 'tag') || inferTag(src, type);
    const tiTitle = fv(f, 'tiTitle');
    const enTitle = fv(f, 'enTitle');
    if (!tiTitle && !enTitle) return null;

    return {
      id: (doc.name || '').split('/').pop() || Math.random().toString(36).slice(2),
      type,
      tag,
      src,
      publishedAt: fv(f, 'publishedAt') || doc.updateTime || '',
      tiTitle,
      tiSummary: fv(f, 'tiSummary') || fv(f, 'tiBrief'),
      enTitle,
      enSummary: fv(f, 'enSummary') || fv(f, 'enSnippet'),
      url: fv(f, 'url') || fv(f, 'sourceUrl'),
    };
  }

  function hhmm(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return '--:--';
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function shortDate(iso) {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10) + ' ' + hhmm(iso);
  }

  function safeUrl(u) {
    return /^https?:\/\//i.test(u || '') ? u : '';
  }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function render() {
    const list = S.filter === 'ALL' ? S.items : S.items.filter((x) => x.type === S.filter);
    $('meta').textContent = list.length + ' ITEMS';

    if (!list.length) {
      $('wire').innerHTML = '<div class="empty">NO WIRE ITEMS IN THIS VIEW</div>';
      return;
    }

    $('wire').innerHTML = list.map((it) => {
      const open = S.openId === it.id;
      const lang = S.itemLang[it.id] || S.lang;
      const useEn = lang === 'en' || !it.tiTitle;
      const title = useEn ? (it.enTitle || it.tiTitle) : it.tiTitle;
      const sum = useEn ? (it.enSummary || it.tiSummary) : (it.tiSummary || it.enSummary);
      const badge = it.type === 'MATCH'
        ? (it.tag && it.tag !== 'MATCH' ? '[MATCH·' + it.tag + ']' : '[MATCH]')
        : '[' + it.tag + ']';
      const link = safeUrl(it.url);
      const nextLang = useEn ? 'TI' : 'EN';

      const canToggle = Boolean(it.tiTitle && it.enTitle);
      return '<article class="row' + (open ? ' open' : '') + '" data-id="' + esc(it.id) + '">' +
        '<button class="row-hd" type="button" aria-expanded="' + (open ? 'true' : 'false') + '">' +
          '<span class="tm">' + esc(hhmm(it.publishedAt)) + '</span>' +
          '<span class="tg' + (it.type === 'MATCH' ? ' match' : '') + '">' + esc(badge) + '</span>' +
          '<span class="hl">' + esc(title) + '</span>' +
        '</button>' +
        (open
          ? '<div class="det">' +
              '<p class="sum">' + esc(sum || title) + '</p>' +
              '<div class="act">' +
                (canToggle ? '<button class="tog" type="button" data-tog="' + esc(it.id) + '">[' + nextLang + ']</button>' : '') +
                (link ? '<a href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">[↗ ' + esc(it.src) + ']</a>' : '<span>' + esc(it.src) + '</span>') +
                '<span>' + esc(shortDate(it.publishedAt)) + '</span>' +
              '</div>' +
            '</div>'
          : '') +
      '</article>';
    }).join('');
  }

  function setUpdated(ts) {
    $('updAt').textContent = hhmm(ts || new Date().toISOString());
  }

  async function loadWire(bypass) {
    const btn = $('btnRef');
    btn.disabled = true;

    if (!bypass) {
      try {
        const raw = sessionStorage.getItem(CACHE_KEY);
        if (raw) {
          const c = JSON.parse(raw);
          if (c && Array.isArray(c.items) && Date.now() - c.ts < CACHE_TTL) {
            S.items = c.items;
            setUpdated(new Date(c.ts).toISOString());
            render();
            btn.disabled = false;
            return;
          }
        }
      } catch (_) {}
    }

    $('meta').textContent = 'SYNCING...';
    try {
      const res = await fetch(API, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const docs = Array.isArray(data.documents) ? data.documents : [];
      const parsed = docs.map(decodeDoc).filter(Boolean);
      S.items = parsed.length ? parsed : FALLBACK;
      const now = Date.now();
      setUpdated(new Date(now).toISOString());
      try {
        sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ts: now, items: S.items }));
      } catch (_) {}
    } catch (_) {
      if (!S.items.length) S.items = FALLBACK;
      setUpdated();
    } finally {
      render();
      btn.disabled = false;
    }
  }

  function setLang(l) {
    S.lang = l;
    S.itemLang = {};
    $('langTi').classList.toggle('on', l === 'ti');
    $('langEn').classList.toggle('on', l === 'en');
    render();
  }

  $('langTi').addEventListener('click', () => setLang('ti'));
  $('langEn').addEventListener('click', () => setLang('en'));
  $('btnRef').addEventListener('click', () => loadWire(true));

  document.querySelectorAll('.flt').forEach((b) => {
    b.addEventListener('click', () => {
      S.filter = b.dataset.f;
      document.querySelectorAll('.flt').forEach((x) => x.classList.toggle('on', x === b));
      render();
    });
  });

  $('wire').addEventListener('click', (e) => {
    const tog = e.target.closest('[data-tog]');
    if (tog) {
      const id = tog.dataset.tog;
      const it = S.items.find((x) => x.id === id);
      const cur = S.itemLang[id] || S.lang;
      const eff = cur === 'en' || !(it && it.tiTitle) ? 'en' : 'ti';
      S.itemLang[id] = eff === 'en' ? 'ti' : 'en';
      render();
      return;
    }
    const hd = e.target.closest('.row-hd');
    if (hd) {
      const row = hd.closest('.row');
      const id = row && row.dataset.id;
      S.openId = S.openId === id ? null : id;
      render();
    }
  });

  loadWire(false);
})();
