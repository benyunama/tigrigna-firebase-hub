(() => {
  'use strict';

  const BASE = 'https://firestore.googleapis.com/v1/projects/tigrigna-heritage-hub/databases/(default)/documents/apps/sports';
  const ARTICLES_API = BASE + '/articles?pageSize=50&orderBy=publishedAt%20desc';
  const SCOREBOARD_API = BASE + '/scoreboard/latest';
  const FD_SITE = 'https://www.football-data.org/';
  const CACHE_KEY = 'leon_fb_v45';
  const SITE_URL = 'https://leonfootball.web.app';
  const CACHE_TTL = 300000;

  const LEAGUES = {
    PL: ['PL', 'ፕሪምየር ሊግ'],
    CL: ['UCL', 'ሻምፕዮንስ ሊግ'],
    PD: ['LIGA', 'ላ ሊጋ'],
    SA: ['SERA', 'ሴሪ ኣ'],
    BL1: ['BL1', 'ቡንደስሊጋ'],
    FL1: ['L1', 'ሊግ 1'],
    ELC: ['CHMP', 'ቻምፕዮንሺፕ'],
    DED: ['ERE', 'ኤረዲቪዚ'],
    PPL: ['PPL', 'ፕሪሜራ ሊጋ'],
    BSA: ['BSA', 'ብራዚሌራኦ'],
    WC: ['WC', 'ዋንጫ ዓለም'],
    EC: ['EURO', 'ዋንጫ ኤውሮጳ'],
  };
  const LG_ORDER = ['PL', 'CL', 'PD', 'SA', 'BL1', 'FL1', 'ELC', 'DED', 'PPL', 'BSA', 'WC', 'EC'];

  const STATUS_MAP = {
    FINISHED: ['FT', 'ውጽኢት'],
    IN_PLAY: ['LIVE', 'ቀጥታ'],
    PAUSED: ['LIVE', 'ቀጥታ'],
    TIMED: ['UPCOMING', 'ቀጻሊ'],
    SCHEDULED: ['UPCOMING', 'ቀጻሊ'],
    POSTPONED: ['PPD', 'ዝተሰጋገረ'],
  };

  const CLUBS = {
    arsenal: 'ኣርሰናል', 'aston villa': 'ኣስቶን ቪላ', bournemouth: 'ቦርንማውዝ',
    brentford: 'ብሬንትፎርድ', brighton: 'ብራይተን', 'brighton hove': 'ብራይተን',
    chelsea: 'ቸልሲ', 'crystal palace': 'ክሪስታል ፓላስ', everton: 'ኤቨርተን',
    fulham: 'ፉልሃም', ipswich: 'ኢፕስዊች', leicester: 'ሌስተር ሲቲ',
    liverpool: 'ሊቨርፑል', 'man city': 'ማን ሲቲ', 'manchester city': 'ማን ሲቲ',
    'man united': 'ማን ዩናይትድ', 'man utd': 'ማን ዩናይትድ', 'manchester united': 'ማን ዩናይትድ',
    newcastle: 'ኒውካስል', nottingham: 'ኖቲንግሃም', 'nottm forest': 'ኖቲንግሃም',
    southampton: 'ሳውዝሃምፕተን', tottenham: 'ቶተንሃም', 'west ham': 'ዌስት ሃም',
    wolves: 'ዎልቭስ', wolverhampton: 'ዎልቭስ', 'real madrid': 'ሪያል ማድሪድ',
    barca: 'ባርሴሎና', 'barça': 'ባርሴሎና', barcelona: 'ባርሴሎና',
    atleti: 'ኣትለቲኮ ማድሪድ', 'atletico madrid': 'ኣትለቲኮ ማድሪድ', 'atlético madrid': 'ኣትለቲኮ ማድሪድ',
    athletic: 'ኣትለቲክ ቢልባኦ', 'athletic club': 'ኣትለቲክ ቢልባኦ', 'real sociedad': 'ሪያል ሶሴዳድ',
    villarreal: 'ቪያሪያል', sevilla: 'ሰቪያ', betis: 'ሪያል ቤቲስ', 'real betis': 'ሪያል ቤቲስ',
    valencia: 'ቫለንስያ', girona: 'ጂሮና', inter: 'ኢንተር ሚላን', 'inter milan': 'ኢንተር ሚላን',
    milan: 'ኤሲ ሚላን', 'ac milan': 'ኤሲ ሚላን', juventus: 'ጁቬንቱስ', napoli: 'ናፖሊ',
    roma: 'ሮማ', lazio: 'ላዝዮ', atalanta: 'ኣታላንታ', fiorentina: 'ፊዮረንቲና',
    bologna: 'ቦሎኛ', bayern: 'ባየርን ሙኒክ', 'bayern munich': 'ባየርን ሙኒክ',
    dortmund: 'ዶርትሙንድ', 'borussia dortmund': 'ዶርትሙንድ', leverkusen: 'ሌቨርኩሰን',
    'bayer leverkusen': 'ሌቨርኩሰን', 'rb leipzig': 'ላይፕዚግ', leipzig: 'ላይፕዚግ',
    frankfurt: 'ፍራንክፈርት', stuttgart: 'ሽቱትጋርት', psg: 'ፒኤስጂ', 'paris sg': 'ፒኤስጂ',
    'paris saint-germain': 'ፒኤስጂ', marseille: 'ማርሰይ', lyon: 'ሊዮን', monaco: 'ሞናኮ',
    lille: 'ሊል', benfica: 'ቤንፊካ', porto: 'ፖርቶ', 'sporting cp': 'ስፖርቲንግ',
    ajax: 'ኣያክስ', psv: 'ፒኤስቪ', celtic: 'ሴልቲክ',
  };

  const FALLBACK_ARTICLES = [
    {
      id: 'fb1',
      type: 'MATCH',
      tag: 'PL',
      src: 'Premier League',
      publishedAt: new Date().toISOString(),
      tiBody: 'ኣርሰናል ኣብ መበል 16 ሰሙን ፕሪምየር ሊግ ንቸልሲ 2-1 ብምስዓር 3 ነጥቢ ሓፊሳ። ቡካዮ ሳካን ጋብሪኤል ማርቲነሊን ንኣርሰናል ሽቶታት ኣመዝጊቦም። ውጽኢት ቀዳማይ እብረ 1-1 ነይሩ።',
      enBody: 'Arsenal defeated Chelsea 2-1 in Premier League Matchday 16 to earn three points. Bukayo Saka and Gabriel Martinelli scored for Arsenal. The halftime score was 1-1.',
      url: '',
    },
  ];

  const S = {
    lang: 'ti',
    filter: 'ALL',
    league: 'ALL',
    items: [],
    scoreboard: { updatedAt: '', sourceUrl: FD_SITE, results: [], fixtures: [] },
    itemLang: {},
  };

  const $ = (id) => document.getElementById(id);

  function fv(f, k) {
    const v = f && f[k];
    if (!v) return '';
    if (v.stringValue !== undefined) return v.stringValue;
    if (v.timestampValue !== undefined) return v.timestampValue;
    if (v.integerValue !== undefined) return Number(v.integerValue);
    if (v.doubleValue !== undefined) return Number(v.doubleValue);
    if (v.arrayValue && Array.isArray(v.arrayValue.values)) {
      return v.arrayValue.values.map((x) => x.stringValue || '').filter(Boolean).join(' ');
    }
    return '';
  }

  function fnum(f, k) {
    const v = f && f[k];
    if (!v || v.nullValue !== undefined) return null;
    if (v.integerValue !== undefined) return Number(v.integerValue);
    if (v.doubleValue !== undefined) return Number(v.doubleValue);
    return null;
  }

  function decodeMatchList(arrVal) {
    const vals = arrVal && arrVal.arrayValue && Array.isArray(arrVal.arrayValue.values)
      ? arrVal.arrayValue.values
      : [];
    return vals
      .map((entry) => {
        const m = entry && entry.mapValue && entry.mapValue.fields;
        if (!m) return null;
        return {
          id: fnum(m, 'id') || 0,
          comp: String(fv(m, 'comp') || 'FB').toUpperCase(),
          utcDate: String(fv(m, 'utcDate') || ''),
          status: String(fv(m, 'status') || 'SCHEDULED').toUpperCase(),
          matchday: fnum(m, 'matchday'),
          home: String(fv(m, 'home') || ''),
          away: String(fv(m, 'away') || ''),
          homeScore: fnum(m, 'homeScore'),
          awayScore: fnum(m, 'awayScore'),
          htHome: fnum(m, 'htHome'),
          htAway: fnum(m, 'htAway'),
        };
      })
      .filter((x) => x && x.home && x.away);
  }

  function decodeScoreboard(doc) {
    const f = doc && doc.fields;
    if (!f) return { updatedAt: '', sourceUrl: FD_SITE, results: [], fixtures: [] };
    return {
      updatedAt: String(fv(f, 'updatedAt') || doc.updateTime || ''),
      sourceUrl: FD_SITE,
      results: decodeMatchList(f.results),
      fixtures: decodeMatchList(f.fixtures),
    };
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

  function safeAttrUrl(u, isMatch) {
    if (isMatch) return '';
    const s = String(u || '').trim();
    if (!s || /^football-data:\/\//i.test(s) || /^https?:\/\/(?:api\.|www\.)?football-data\.org\b/i.test(s)) {
      return '';
    }
    return /^https?:\/\//i.test(s) ? s : '';
  }

  function decodeDoc(doc) {
    const f = doc && doc.fields;
    if (!f) return null;
    const legacyCat = String(fv(f, 'category') || '').toLowerCase();
    if (legacyCat && legacyCat !== 'football') return null;

    const rawType = String(fv(f, 'type') || '').toUpperCase();
    const srcType = String(fv(f, 'sourceType') || '').toLowerCase();
    const type = rawType === 'MATCH' || srcType === 'football-data' ? 'MATCH' : 'NEWS';
    const src = String(fv(f, 'src') || fv(f, 'sourceName') || 'Football');
    const tag = String(fv(f, 'tag') || inferTag(src, type));

    // Single content block with graceful fallback for older docs that only had tiTitle / tiBrief
    const tiBody = String(fv(f, 'tiBody') || fv(f, 'tiSummary') || fv(f, 'tiBrief') || fv(f, 'tiTitle') || '').trim();
    const enBody = String(fv(f, 'enBody') || fv(f, 'enSummary') || fv(f, 'enSnippet') || fv(f, 'enTitle') || '').trim();
    if (!tiBody && !enBody) return null;

    return {
      id: (doc.name || '').split('/').pop() || Math.random().toString(36).slice(2),
      type,
      tag,
      src,
      publishedAt: String(fv(f, 'publishedAt') || doc.updateTime || ''),
      tiBody,
      enBody,
      url: safeAttrUrl(fv(f, 'url') || fv(f, 'sourceUrl'), type === 'MATCH'),
    };
  }

  function trClub(name) {
    if (S.lang !== 'ti') return name;
    const norm = String(name || '')
      .toLowerCase()
      .replace(/\b(?:fc|cf|sc|ac|afc|bc|sv|tsg|vfb|vfl|sl|1\.)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return CLUBS[norm] || CLUBS[String(name || '').toLowerCase()] || name;
  }

  function lgCode(comp) {
    const e = LEAGUES[comp];
    return e ? e[0] : comp;
  }

  function lgBadge(comp) {
    const e = LEAGUES[comp];
    if (!e) return '[' + comp + ']';
    return S.lang === 'ti' ? '[' + e[1] + ']' : '[' + e[0] + ']';
  }

  function trStatus(st) {
    const e = STATUS_MAP[st] || STATUS_MAP.SCHEDULED;
    return S.lang === 'ti' ? e[1] : e[0];
  }

  function hhmm(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return '--:--';
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function localDayTime(iso) {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '--';
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
    return mon + ' ' + String(d.getDate()).padStart(2, '0') + ' ' + hhmm(iso);
  }

  function shortDayMon(iso) {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '';
    const mon = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][d.getMonth()];
    return String(d.getDate()).padStart(2, '0') + ' ' + mon;
  }

  function shortDate(iso) {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10) + ' ' + hhmm(iso);
  }

  function shareText(text, btnEl) {
    const payload = String(text || '').trim() + '\n' + SITE_URL;
    if (navigator.share) {
      navigator.share({ title: 'LEON FOOTBALL', text: payload }).catch(() => {});
      return;
    }
    const flash = (lbl) => {
      if (!btnEl) return;
      const orig = btnEl.textContent;
      btnEl.textContent = lbl;
      setTimeout(() => {
        btnEl.textContent = orig;
      }, 1500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(payload).then(() => flash('[COPIED]')).catch(() => {
        window.open('https://wa.me/?text=' + encodeURIComponent(payload), '_blank', 'noopener,noreferrer');
      });
    } else {
      window.open('https://wa.me/?text=' + encodeURIComponent(payload), '_blank', 'noopener,noreferrer');
    }
  }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderLeagueBar(matches) {
    const bar = $('lgBar');
    const present = new Set(matches.map((m) => m.comp));
    const ordered = LG_ORDER.filter((c) => present.has(c)).concat(
      [...present].filter((c) => !LG_ORDER.includes(c)).sort()
    );
    if (S.league !== 'ALL' && !present.has(S.league)) S.league = 'ALL';
    if (!ordered.length) {
      bar.classList.add('hide');
      bar.innerHTML = '';
      return;
    }
    bar.classList.remove('hide');
    bar.innerHTML =
      '<button class="lg-btn' + (S.league === 'ALL' ? ' on' : '') + '" data-lg="ALL" type="button">ALL</button>' +
      ordered
        .map(
          (c) =>
            '<button class="lg-btn' + (S.league === c ? ' on' : '') + '" data-lg="' + esc(c) + '" type="button">' +
            esc(lgCode(c)) +
            '</button>'
        )
        .join('');
  }

  function renderScoreboard(mode) {
    const all = mode === 'RESULTS' ? S.scoreboard.results : S.scoreboard.fixtures;
    renderLeagueBar(all);
    const list = S.league === 'ALL' ? all : all.filter((m) => m.comp === S.league);
    $('meta').textContent = list.length + ' ' + mode;

    if (!list.length) {
      $('wire').innerHTML =
        '<div class="empty">NO ' + mode + ' AVAILABLE YET — RUN SYNC TO REFRESH FROM FOOTBALL-DATA.ORG</div>';
      return;
    }

    const isRes = mode === 'RESULTS';
    const htLabel = S.lang === 'ti' ? '1ይ እብረ' : 'HT';
    const rows = list
      .map((m) => {
        const live = m.status === 'IN_PLAY' || m.status === 'PAUSED';
        const hasScore = typeof m.homeScore === 'number' && typeof m.awayScore === 'number';
        const scoreCell = hasScore ? m.homeScore + ' - ' + m.awayScore : isRes ? '-' : hhmm(m.utcDate);
        const stText = isRes
          ? trStatus('FINISHED') + ' · ' + localDayTime(m.utcDate).slice(0, 6)
          : live
            ? trStatus(m.status)
            : localDayTime(m.utcDate);
        const htText =
          isRes && typeof m.htHome === 'number' && typeof m.htAway === 'number'
            ? htLabel + ' ' + m.htHome + '-' + m.htAway
            : m.matchday
              ? 'MD ' + m.matchday
              : '';
        const shareLine =
          lgBadge(m.comp) + ' ' + trClub(m.home) + ' ' + scoreCell + ' ' + trClub(m.away) +
          (htText ? ' (' + htText + ')' : '');
        return (
          '<tr>' +
          '<td class="sb-comp">' + esc(lgBadge(m.comp)) + '</td>' +
          '<td class="sb-st' + (live ? ' live' : '') + '">' + esc(stText) + '</td>' +
          '<td class="sb-tm sb-home">' + esc(trClub(m.home)) + '</td>' +
          '<td class="sb-sc' + (!hasScore ? ' vs' : '') + '">' + esc(scoreCell) + '</td>' +
          '<td class="sb-tm">' + esc(trClub(m.away)) + '</td>' +
          '<td class="sb-ht">' + esc(htText) + '</td>' +
          '<td><button class="sb-shr" type="button" data-sbshr="' + esc(shareLine) + '">[SHARE]</button></td>' +
          '</tr>'
        );
      })
      .join('');

    $('wire').innerHTML =
      '<div class="sb-note">' +
      '<span>' + esc(mode) + ' · ' + esc(S.lang === 'ti' ? 'ትግርኛ' : 'ENGLISH') + '</span>' +
      '<span>SOURCE: <a href="' + FD_SITE + '" target="_blank" rel="noopener noreferrer">FOOTBALL-DATA.ORG</a>' +
      (S.scoreboard.updatedAt ? ' · ' + esc(shortDate(S.scoreboard.updatedAt)) : '') +
      '</span>' +
      '</div>' +
      '<div class="sb-wrap"><table class="sb-tbl">' +
      '<thead><tr><th>COMP</th><th>' + (isRes ? 'STATUS' : 'TIME') + '</th><th class="sb-home">HOME</th><th class="sb-sc">' + (isRes ? 'SCORE' : 'KO') + '</th><th>AWAY</th><th class="sb-ht">' + (isRes ? 'HT' : 'ROUND') + '</th><th></th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>';
  }

  function hasGeez(str) {
    return /[\u1200-\u135A]/.test(String(str || ''));
  }

  function formatBodyHtml(text, isNews, useEn) {
    const s = String(text || '');
    if (!isNews) return esc(s);
    const sep = useEn ? ': ' : '፡ ';
    const idx = s.indexOf(sep);
    if (idx >= 6 && idx <= 120) {
      return (
        '<span class="lead">' +
        esc(s.slice(0, idx + 1)) +
        '</span> ' +
        esc(s.slice(idx + sep.length))
      );
    }
    return esc(s);
  }

  function renderArticles() {
    $('lgBar').classList.add('hide');
    let list = S.filter === 'ALL' ? S.items : S.items.filter((x) => x.type === S.filter);
    // In TI mode, strictly show only translated Tigrigna items (never leak untranslated English pending docs)
    if (S.lang === 'ti') {
      list = list.filter((x) => hasGeez(x.tiBody));
    }
    $('meta').textContent = list.length + ' ITEMS';

    if (!list.length) {
      $('wire').innerHTML =
        S.lang === 'ti'
          ? '<div class="empty">ዜናታት ብትግርኛ ይዳለዉ ኣለዉ… (Switch to EN or refresh shortly)</div>'
          : '<div class="empty">NO ARTICLES IN THIS VIEW</div>';
      return;
    }

    $('wire').innerHTML = list
      .map((it) => {
        const lang = S.itemLang[it.id] || S.lang;
        const useEn = lang === 'en' || !it.tiBody;
        const text = useEn ? it.enBody || it.tiBody : it.tiBody;
        const badge =
          it.type === 'MATCH'
            ? it.tag && it.tag !== 'MATCH'
              ? '[MATCH·' + it.tag + ']'
              : '[MATCH]'
            : '[' + it.tag + ']';
        const link = safeAttrUrl(it.url, it.type === 'MATCH');
        const nextLang = useEn ? 'TI' : 'EN';
        const canToggle = Boolean(it.tiBody && it.enBody);

        const tagEl =
          it.type === 'NEWS' && link
            ? '<a class="tg tg-link" href="' + esc(link) + '" target="_blank" rel="noopener noreferrer" title="Source: ' + esc(it.src) + '">' + esc(badge) + '</a>'
            : '<span class="tg' + (it.type === 'MATCH' ? ' match' : '') + '">' + esc(badge) + '</span>';

        return (
          '<article class="item">' +
          '<div class="item-top">' +
          '<span class="tm">' + esc(hhmm(it.publishedAt)) + '</span>' +
          tagEl +
          '</div>' +
          '<div class="blk">' +
          '<p class="body">' + formatBodyHtml(text, it.type === 'NEWS', useEn) + '</p>' +
          '<div class="act">' +
          '<button class="shr" type="button" data-shr="' + esc(it.id) + '">[SHARE]</button>' +
          (canToggle ? '<button class="tog" type="button" data-tog="' + esc(it.id) + '">[' + nextLang + ']</button>' : '') +
          '<span>' + esc(shortDayMon(it.publishedAt)) + '</span>' +
          '</div>' +
          '</div>' +
          '</article>'
        );
      })
      .join('');
  }

  function syncLiveBadge() {
    const el = $('liveTag');
    if (!el) return;
    const all = (S.scoreboard.fixtures || []).concat(S.scoreboard.results || []);
    const liveCount = all.filter((m) => m.status === 'IN_PLAY' || m.status === 'PAUSED').length;
    if (liveCount > 0) {
      el.textContent = S.lang === 'ti' ? '[ቀጥታ ' + liveCount + ']' : '[LIVE ' + liveCount + ']';
      el.classList.remove('hide');
    } else {
      el.classList.add('hide');
    }
  }

  function render() {
    syncLiveBadge();
    if (S.filter === 'RESULTS' || S.filter === 'FIXTURES') {
      renderScoreboard(S.filter);
    } else {
      renderArticles();
    }
  }

  function setUpdated(ts) {
    $('updAt').textContent = hhmm(ts || new Date().toISOString());
  }

  function fetchJson(url, ms) {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), ms || 12000) : null;
    return fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .finally(() => {
        if (timer) clearTimeout(timer);
      });
  }

  function readCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function writeCache(ts) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ ts, items: S.items, scoreboard: S.scoreboard }));
    } catch (_) {}
  }

  async function loadAll(bypass) {
    const btn = $('btnRef');
    btn.disabled = true;

    const cached = readCache();
    if (cached && Array.isArray(cached.items) && cached.items.length) {
      S.items = cached.items;
      if (cached.scoreboard) S.scoreboard = cached.scoreboard;
      setUpdated(new Date(cached.ts).toISOString());
      render();
      if (!bypass && Date.now() - cached.ts < CACHE_TTL) {
        btn.disabled = false;
        return;
      }
    } else {
      $('meta').textContent = 'SYNCING...';
    }

    const artPromise = fetchJson(ARTICLES_API, 12000)
      .then((data) => {
        const docs = Array.isArray(data.documents) ? data.documents : [];
        const parsed = docs.map(decodeDoc).filter(Boolean);
        S.items = parsed.length ? parsed : FALLBACK_ARTICLES;
        const now = Date.now();
        setUpdated(new Date(now).toISOString());
        writeCache(now);
        render();
      })
      .catch(() => {
        if (!S.items.length) S.items = FALLBACK_ARTICLES;
        setUpdated();
        render();
      });

    const sbPromise = fetchJson(SCOREBOARD_API, 12000)
      .then((data) => {
        if (data) {
          S.scoreboard = decodeScoreboard(data);
          writeCache(Date.now());
          syncLiveBadge();
          if (S.filter === 'RESULTS' || S.filter === 'FIXTURES') render();
        }
      })
      .catch(() => {});

    await Promise.allSettled([artPromise, sbPromise]);
    btn.disabled = false;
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
  $('btnRef').addEventListener('click', () => loadAll(true));
  $('liveTag').addEventListener('click', () => {
    S.filter = 'FIXTURES';
    S.league = 'ALL';
    document.querySelectorAll('.flt').forEach((x) => x.classList.toggle('on', x.dataset.f === 'FIXTURES'));
    render();
  });

  document.querySelectorAll('.flt').forEach((b) => {
    b.addEventListener('click', () => {
      S.filter = b.dataset.f;
      document.querySelectorAll('.flt').forEach((x) => x.classList.toggle('on', x === b));
      render();
    });
  });

  $('lgBar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lg]');
    if (!b) return;
    S.league = b.dataset.lg;
    render();
  });

  $('wire').addEventListener('click', (e) => {
    const sbShr = e.target.closest('[data-sbshr]');
    if (sbShr) {
      shareText(sbShr.dataset.sbshr, sbShr);
      return;
    }
    const shr = e.target.closest('[data-shr]');
    if (shr) {
      const it = S.items.find((x) => x.id === shr.dataset.shr);
      if (it) {
        const lang = S.itemLang[it.id] || S.lang;
        const useEn = lang === 'en' || !it.tiBody;
        const body = useEn ? it.enBody || it.tiBody : it.tiBody;
        shareText(body, shr);
      }
      return;
    }
    const tog = e.target.closest('[data-tog]');
    if (!tog) return;
    const id = tog.dataset.tog;
    const it = S.items.find((x) => x.id === id);
    const cur = S.itemLang[id] || S.lang;
    const eff = cur === 'en' || !(it && it.tiBody) ? 'en' : 'ti';
    S.itemLang[id] = eff === 'en' ? 'ti' : 'en';
    render();
  });

  loadAll(false);
})();
