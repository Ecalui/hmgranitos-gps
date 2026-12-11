/* =====================================================================
   HMGRANITOS GPS — sync.js
   Offline-first: a app continua a ler/escrever no localStorage (como antes).
   Este ficheiro apanha essas escritas e sincroniza-as com o Supabase.

   - Sem rede  → tudo fica no localStorage; envia quando a rede voltar.
   - Cada dispositivo guarda uma "fotografia" (snapshot) do que o servidor já
     tem; a diferença entre o localStorage e o snapshot = alterações pendentes.
   - Primeira vez: os dados locais são enviados (= a migração).
   ===================================================================== */
(function () {
  'use strict';

  var CFG = window.HM_SUPABASE || {};
  var LS = window.localStorage;
  var _setItem = Storage.prototype.setItem;
  var CHUNK = 300, PAGE = 1000;
  var INIT_KEY = 'HM_SYNC_INIT', AUTH_FLAG = 'HM_AUTH_OK';

  var _getItem = Storage.prototype.getItem;
  function parse(s, d) { try { var v = JSON.parse(s); return v == null ? d : v; } catch (e) { return d; } }

  /* ---------- armazenamento compacto ----------
     O localStorage só aguenta ~5 milhões de caracteres. Com milhares de viagens, o JSON normal
     não cabe. Os conjuntos grandes são guardados em formato "por colunas" com dicionário
     (motorista, viatura, rota… repetem-se muito). É transparente: a app continua a ler/gravar
     o JSON normal, o getItem/setItem abaixo convertem. */
  var PACK_MIN = 150000, PACK_TAG = 'HMP1:', ABSENT = '\u0001absent';
  function isPlain(o) { return o && typeof o === 'object' && !Array.isArray(o); }
  function pack(arr) {
    var n = arr.length, keys = [], seen = {}, i, j;
    for (i = 0; i < n; i++) { if (!isPlain(arr[i])) return null; for (var k in arr[i]) if (!seen[k]) { seen[k] = 1; keys.push(k); } }
    var cols = {};
    keys.forEach(function (k) {
      var map = new Map(), dict = [], idx = new Array(n), r, has, key, v;
      for (i = 0; i < n; i++) {
        r = arr[i]; has = Object.prototype.hasOwnProperty.call(r, k); v = r[k];
        key = has ? JSON.stringify(v) : '\u0000a';
        j = map.get(key);
        if (j === undefined) { j = dict.length; map.set(key, j); var m = {}; m[ABSENT] = 1; dict.push(has ? v : m); }
        idx[i] = j;
      }
      cols[k] = (dict.length * 4 > n) ? { v: idx.map(function (x) { return dict[x]; }) } : { d: dict, i: idx };
    });
    return PACK_TAG + JSON.stringify({ n: n, k: keys, c: cols });
  }
  function unpack(str) {
    var p = JSON.parse(str.slice(PACK_TAG.length)), out = new Array(p.n), i;
    for (i = 0; i < p.n; i++) out[i] = {};
    p.k.forEach(function (k) {
      var c = p.c[k], v;
      for (i = 0; i < p.n; i++) {
        v = c.v ? c.v[i] : c.d[c.i[i]];
        if (!(v && typeof v === 'object' && v[ABSENT] === 1)) out[i][k] = v;
      }
    });
    return JSON.stringify(out);
  }
  var unpackCache = {};
  function putLS(k, v) {                       // grava (compactando se for grande)
    if (typeof v === 'string' && v.length > PACK_MIN && v.charAt(0) === '[' && (KEYS_LS[k])) {
      try { var a = parse(v, null); var pk = Array.isArray(a) && pack(a); if (pk) v = pk; } catch (e) { /* grava normal */ }
    }
    _setItem.call(LS, k, v);
  }
  function rawSet(k, v) { putLS(k, v); }
  var KEYS_LS = { HM_LOGISTICA_DB: 1, HM_OFICINA_DB: 1 };
  Storage.prototype.getItem = function (k) {
    var v = _getItem.call(this, k);
    if (this === LS && typeof v === 'string' && v.indexOf(PACK_TAG) === 0) {
      var c = unpackCache[k];
      if (c && c.src === v) return c.plain;
      var plain = unpack(v); unpackCache[k] = { src: v, plain: plain }; return plain;
    }
    return v;
  };

  /* ---------- utilitários: assinatura estável de uma linha ---------- */
  function stable(o) {
    var ks = Object.keys(o).sort(), s = '{', v;
    for (var i = 0; i < ks.length; i++) {
      v = o[ks[i]];
      s += ks[i] + ':' + ((v && typeof v === 'object' && !Array.isArray(v)) ? stable(v) : JSON.stringify(v)) + ',';
    }
    return s + '}';
  }
  function cyrb53(str) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57, ch;
    for (var i = 0; i < str.length; i++) {
      ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  function sig(row) { return cyrb53(stable(row)); }

  /* ---------- mapeamento app (camelCase) <-> base de dados (snake_case) ---------- */
  // [chaveNaApp, colunaNaBD, tipo, (opcional) {values, def}]
  var VIAGENS = [
    ['date', 'date', 'date'], ['driver', 'driver', 'text'], ['truck', 'truck', 'text'],
    ['brand', 'brand', 'text'], ['client', 'client', 'text'], ['route', 'route', 'text'],
    ['qty', 'qty', 'int'], ['dep', 'dep', 'text'], ['arrDest', 'arr_dest', 'text'],
    ['depVolta', 'dep_volta', 'text'], ['arr', 'arr', 'text'], ['tIda', 't_ida', 'text'],
    ['tVolta', 't_volta', 'text'], ['time', 'time_total', 'text'], ['stop', 'stop', 'text'],
    ['km', 'km', 'int'], ['blocks', 'blocks', 'int'],
    ['status', 'status', 'text', { values: ['CONCLUIDA', 'INTERMEDIA', 'INCOMPLETA'], def: 'CONCLUIDA' }],
    ['breakdown', 'breakdown', 'text']
  ];
  var OFICINA = [
    ['truck', 'truck', 'text'], ['brand', 'brand', 'text'], ['driver', 'driver', 'text'],
    ['avaria', 'avaria', 'text'], ['dataEntrada', 'data_entrada', 'date'],
    ['horaEntrada', 'hora_entrada', 'text'], ['dataSaida', 'data_saida', 'date'],
    ['horaSaida', 'hora_saida', 'text'],
    ['estado', 'estado', 'text', { values: ['EM_REPARACAO', 'AGUARDA_PECAS', 'REPARADO'], def: 'EM_REPARACAO' }],
    ['peca', 'peca', 'text'], ['obs', 'obs', 'text'], ['autoSaida', 'auto_saida', 'bool']
  ];

  function toServer(spec, row) {
    var out = { id: row.id }, known = { id: 1 };
    spec.forEach(function (c) {
      var a = c[0], col = c[1], t = c[2], en = c[3], v = row[a];
      known[a] = 1;
      if (t === 'text') v = (v == null) ? '' : String(v);
      else if (t === 'date') v = (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) ? v.slice(0, 10) : null;
      else if (t === 'int') { v = parseInt(v, 10); if (isNaN(v)) v = 0; }
      else if (t === 'bool') v = !!v;
      if (en && en.values.indexOf(v) < 0) v = en.def;
      out[col] = v;
    });
    var extra = {};
    Object.keys(row).forEach(function (k) { if (!known[k]) extra[k] = row[k]; });
    out.extra = extra;
    return out;
  }
  function fromServer(spec, s) {
    var row = Object.assign({}, s.extra || {}, { id: s.id });
    spec.forEach(function (c) {
      var v = s[c[1]];
      if (v == null) v = (c[2] === 'int') ? 0 : (c[2] === 'bool' ? false : '');
      row[c[0]] = v;
    });
    return row;
  }

  /* ---------- os 4 conjuntos de dados ---------- */
  function listDataset(name, key, table, spec) {
    return {
      name: name, key: key, table: table, pk: 'id', order: 'seq',
      read: function () {
        var m = new Map(), arr = parse(LS.getItem(key), []);
        if (!Array.isArray(arr)) arr = [];
        arr.forEach(function (r) { if (r && r.id) m.set(r.id, r); });
        return m;
      },
      write: function (rows) { rawSet(key, JSON.stringify(rows)); },
      toServer: function (r) { return toServer(spec, r); },
      fromServer: function (s) { return fromServer(spec, s); }
    };
  }
  var DATASETS = [
    listDataset('viagens', 'HM_LOGISTICA_DB', 'viagens', VIAGENS),
    listDataset('oficina', 'HM_OFICINA_DB', 'oficina', OFICINA),
    { // HM_CUSTOM_ROUTES: ["Rota A","Rota B"]
      name: 'rotas', key: 'HM_CUSTOM_ROUTES', table: 'rotas_custom', pk: 'nome', order: 'created_at',
      read: function () {
        var m = new Map(), arr = parse(LS.getItem(this.key), []);
        if (Array.isArray(arr)) arr.forEach(function (n) { if (n) m.set(n, { nome: n }); });
        return m;
      },
      write: function (rows) { rawSet(this.key, JSON.stringify(rows.map(function (r) { return r.nome; }))); },
      toServer: function (r) { return { nome: r.nome }; },
      fromServer: function (s) { return { nome: s.nome }; }
    },
    { // HM_BLOCK_ADJUSTMENTS: {"Rota":10}
      name: 'ajustes', key: 'HM_BLOCK_ADJUSTMENTS', table: 'ajustes_blocos', pk: 'rota', order: 'rota',
      read: function () {
        var m = new Map(), o = parse(LS.getItem(this.key), {});
        Object.keys(o || {}).forEach(function (r) { m.set(r, { rota: r, valor: parseInt(o[r], 10) || 0 }); });
        return m;
      },
      write: function (rows) {
        var o = {}; rows.forEach(function (r) { o[r.rota] = r.valor; });
        rawSet(this.key, JSON.stringify(o));
      },
      toServer: function (r) { return { rota: r.rota, valor: parseInt(r.valor, 10) || 0 }; },
      fromServer: function (s) { return { rota: s.rota, valor: s.valor || 0 }; }
    }
  ];
  var KEYS = {}; DATASETS.forEach(function (d) { KEYS[d.key] = d; });

  /* ---------- snapshot: o que o servidor já tem (id -> assinatura) ---------- */
  function snapKey(ds) { return 'HM_SYNC_SNAP_' + ds.table; }
  function readSnap(ds) { return parse(LS.getItem(snapKey(ds)), {}); }
  function writeSnap(ds, s) { rawSet(snapKey(ds), JSON.stringify(s)); }

  var diffMemo = {};
  function diff(ds) {
    // memo: se nem os dados nem o snapshot mudaram (mesma string), reaproveita o resultado
    var raw = _getItem.call(LS, ds.key), sraw = _getItem.call(LS, snapKey(ds)), m = diffMemo[ds.name];
    if (m && m.raw === raw && m.sraw === sraw) return m.res;
    var res = diffCalc(ds);
    diffMemo[ds.name] = { raw: raw, sraw: sraw, res: res };
    return res;
  }
  function diffCalc(ds) {
    var local = ds.read(), snap = readSnap(ds), ups = [], dels = [];
    local.forEach(function (row, id) { var s = sig(row); if (snap[id] !== s) ups.push({ id: id, row: row, s: s }); });
    Object.keys(snap).forEach(function (id) { if (!local.has(id)) dels.push(id); });
    return { local: local, snap: snap, ups: ups, dels: dels };
  }
  function pendingCount() {
    var n = 0;
    DATASETS.forEach(function (ds) { var d = diff(ds); n += d.ups.length + d.dels.length; });
    return n;
  }

  /* ---------- cliente Supabase + sessão ---------- */
  var sb = null, session = null, busy = false, again = false, timer = null, retry = null;
  var status = { state: 'idle', msg: '' }, pendingN = 0, recountTimer = null;
  function recount() { try { pendingN = pendingCount(); } catch (e) {} render(); }
  function recountSoon() { clearTimeout(recountTimer); recountTimer = setTimeout(recount, 800); }

  function initClient() {
    if (!CFG.url || !CFG.anonKey || /COLOCA/.test(CFG.url + CFG.anonKey)) {
      console.warn('[HMSync] supabase-config.js por preencher — a app funciona só em local.');
      return false;
    }
    if (!window.supabase || !window.supabase.createClient) {
      console.warn('[HMSync] vendor/supabase.js não carregou.');
      return false;
    }
    sb = window.supabase.createClient(CFG.url, CFG.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'hm-sb-auth' }
    });
    sb.auth.onAuthStateChange(function (event, s) {
      session = s || null;
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') { if (s) rawSet(AUTH_FLAG, s.user.email || '1'); schedule(200); }
      if (event === 'SIGNED_OUT') {
        LS.removeItem(AUTH_FLAG);
        window.dispatchEvent(new CustomEvent('hm:signedout'));
      }
      render();
    });
    sb.auth.getSession().then(function (r) {
      session = (r && r.data && r.data.session) || null;
      render();
      if (session) schedule(300);
    }).catch(function () { render(); });
    return true;
  }

  /* ---------- enviar alterações locais ---------- */
  async function flush() {
    for (var i = 0; i < DATASETS.length; i++) {
      var ds = DATASETS[i], d = diff(ds), snap = d.snap, k;
      if (!d.ups.length && !d.dels.length) continue;
      try {
        for (k = 0; k < d.ups.length; k += CHUNK) {
          var part = d.ups.slice(k, k + CHUNK);
          var res = await sb.from(ds.table).upsert(part.map(function (u) { return ds.toServer(u.row); }), { onConflict: ds.pk });
          if (res.error) throw res.error;
          part.forEach(function (u) { snap[u.id] = u.s; });
        }
        if (d.dels.length) {
          var total = Object.keys(snap).length;
          if (d.dels.length >= 20 && d.dels.length > total * 0.5 &&
              !confirm('Vai apagar ' + d.dels.length + ' registos (' + ds.name + ') no servidor, para todos os dispositivos.\n\nSe foste TU que apagaste de propósito: OK.\nSe NÃO apagaste nada (ex.: erro de sincronização): carrega em CANCELAR para repor os dados a partir do servidor.')) {
            writeSnap(ds, snap);
            await applyServer(ds, await fetchAll(ds), true);   // repõe
            snap = readSnap(ds);                               // (o finally grava esta versão)
            notifyApp();
            continue;
          }
          for (k = 0; k < d.dels.length; k += CHUNK) {
            var ids = d.dels.slice(k, k + CHUNK);
            var r2 = await sb.from(ds.table).delete().in(ds.pk, ids);
            if (r2.error) throw r2.error;
            ids.forEach(function (id) { delete snap[id]; });
          }
        }
      } finally { writeSnap(ds, snap); }
    }
  }

  /* ---------- trazer dados do servidor ---------- */
  async function fetchAll(ds) {
    var all = [], from = 0;
    for (;;) {
      var r = await sb.from(ds.table).select('*').order(ds.order, { ascending: true }).range(from, from + PAGE - 1);
      if (r.error) throw r.error;
      all = all.concat(r.data || []);
      if (!r.data || r.data.length < PAGE) break;
      from += PAGE;
    }
    return all;
  }

  // devolve true se alterou o localStorage
  async function applyServer(ds, srvRaw, force) {
    var d = diff(ds);
    if (!force && (d.ups.length || d.dels.length)) return false;   // há alterações locais por enviar: não pisar
    if (!force && d.local.size >= 20 && srvRaw.length < d.local.size * 0.5) {
      // o servidor tem muito menos do que este dispositivo: pode ser erro ou reset noutro aparelho
      if (!confirm('O servidor tem só ' + srvRaw.length + ' registos (' + ds.name + ') e este dispositivo tem ' + d.local.size + '.\n\n' +
                   'OK = aceitar o servidor (apaga aqui).\nCancelar = manter os dados deste dispositivo e voltar a enviá-los.')) {
        writeSnap(ds, {});          // trata tudo como "por enviar"
        schedule(300);
        return false;
      }
    }
    var rows = srvRaw.map(ds.fromServer), snap = {}, same = (rows.length === d.local.size);
    rows.forEach(function (r) {
      var id = r[ds.pk], s = sig(r);
      snap[id] = s;
      if (same && (!d.local.has(id) || sig(d.local.get(id)) !== s)) same = false;
    });
    if (!same) {
      try { ds.write(rows); }
      catch (e) { throw new Error('Armazenamento local cheio ao gravar ' + ds.name + ' (' + rows.length + ' registos). ' + (e && e.message || '')); }
    }
    writeSnap(ds, snap);            // só depois de os dados locais estarem gravados
    return !same;
  }
  async function pull() {
    var changed = false;
    for (var i = 0; i < DATASETS.length; i++) {
      if (await applyServer(DATASETS[i], await fetchAll(DATASETS[i]), false)) changed = true;
    }
    if (changed) notifyApp();
  }
  function notifyApp() { if (typeof window.HM_onRemoteData === 'function') { try { window.HM_onRemoteData(); } catch (e) { console.warn(e); } } }

  /* ---------- primeira sincronização (= migração) ---------- */
  async function firstSync() {
    var via = DATASETS[0], serverVia = await fetchAll(via), localVia = via.read().size;
    if (localVia > 0 && serverVia.length > 0) {
      var merge = confirm('Este dispositivo tem ' + localVia + ' viagens e o servidor já tem ' + serverVia.length + '.\n\n' +
        'OK = juntar os dois (pode duplicar se forem os mesmos dados).\n' +
        'Cancelar = descartar os dados DESTE dispositivo e usar os do servidor.\n\n' +
        '(Se não tens a certeza, carrega em Cancelar e faz antes um Backup.)');
      if (!merge) {
        for (var i = 0; i < DATASETS.length; i++) await applyServer(DATASETS[i], await fetchAll(DATASETS[i]), true);
        rawSet(INIT_KEY, '1'); notifyApp(); return;
      }
    }
    await flush(); await pull(); rawSet(INIT_KEY, '1');
  }

  /* ---------- orquestração ---------- */
  async function sync() {
    if (!sb || !session || !navigator.onLine) { render(); return; }
    if (busy) { again = true; return; }
    busy = true; setStatus('sync');
    try {
      if (!LS.getItem(INIT_KEY)) await firstSync();
      else { await flush(); await pull(); }
      recount(); setStatus('ok');
    } catch (e) {
      recount();
      console.warn('[HMSync]', e);
      setStatus('err', (e && (e.message || e.details || e.hint)) ? [e.message, e.details, e.hint, e.code].filter(Boolean).join(' | ') : String(e));
      clearTimeout(retry); retry = setTimeout(sync, 30000);
    } finally {
      busy = false;
      if (again) { again = false; schedule(300); }
    }
  }
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(sync, ms == null ? 1500 : ms); }

  // apanha escritas da app nas 4 chaves
  Storage.prototype.setItem = function (k, v) {
    if (this === LS && KEYS_LS[k]) putLS(k, v); else _setItem.call(this, k, v);
    if (this === LS && KEYS[k]) { schedule(); recountSoon(); }
  };
  var _rem = Storage.prototype.removeItem;
  Storage.prototype.removeItem = function (k) {
    _rem.call(this, k);
    if (this === LS && KEYS[k]) { schedule(); recountSoon(); }
  };

  window.addEventListener('online', function () { schedule(500); render(); });
  window.addEventListener('offline', render);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) schedule(500); });
  setInterval(function () { if (!document.hidden) schedule(0); }, 300000);   // de 5 em 5 min

  /* ---------- indicador de estado (canto inferior esquerdo) ---------- */
  var pill = null;
  function setStatus(state, msg) { status = { state: state, msg: msg || '' }; render(); }
  function render() {
    if (!pill) return;
    var p = pendingN, txt, col;
    if (!sb) { txt = 'Só local'; col = '#6b7280'; }
    else if (!session) { txt = 'Sem sessão — tocar para entrar'; col = '#f59e0b'; }
    else if (!navigator.onLine) { txt = 'Offline' + (p ? ' · ' + p + ' por enviar' : ''); col = '#f59e0b'; }
    else if (status.state === 'sync') { txt = 'A sincronizar…'; col = '#3b82f6'; }
    else if (status.state === 'err') { txt = 'Erro de sync' + (p ? ' · ' + p + ' por enviar' : ''); col = '#ef4444'; pill.title = status.msg; }
    else { txt = p ? p + ' por enviar' : 'Sincronizado'; col = p ? '#f59e0b' : '#22c55e'; }
    pill.firstChild.style.background = col;
    pill.childNodes[1].textContent = txt;
    pill.childNodes[2].style.display = session ? '' : 'none';
  }
  function buildPill() {
    pill = document.createElement('div');
    pill.style.cssText = 'position:fixed;left:10px;bottom:10px;z-index:1500;display:flex;align-items:center;gap:7px;' +
      'padding:6px 11px;border-radius:20px;font:500 11px "DM Sans",system-ui,sans-serif;cursor:pointer;' +
      'background:var(--card,#1c2029);color:var(--text,#e5e7eb);border:1px solid var(--border,#2a2f3a);opacity:.92';
    var dot = document.createElement('span'); dot.style.cssText = 'width:8px;height:8px;border-radius:50%;background:#6b7280';
    var lbl = document.createElement('span');
    var out = document.createElement('span'); out.textContent = '· sair'; out.style.cssText = 'color:var(--muted,#9ca3af);text-decoration:underline';
    pill.appendChild(dot); pill.appendChild(lbl); pill.appendChild(out);
    pill.addEventListener('click', function (e) {
      if (e.target === out) { api.signOut(); return; }
      if (sb && !session && typeof window.HM_showLogin === 'function') window.HM_showLogin();
      else if (status.state === 'err') { alert('Erro de sincronização:\n\n' + status.msg + '\n\nA tentar de novo…'); schedule(0); }
      else schedule(0);
    });
    document.body.appendChild(pill);
    recountSoon();
    render();
  }

  /* ---------- API pública ---------- */
  var api = {
    configured: function () { return !!sb; },
    hasLocalAuth: function () { return !!LS.getItem(AUTH_FLAG); },
    signIn: async function (email, password) {
      if (!sb) throw new Error('Supabase não configurado (supabase-config.js).');
      var r = await sb.auth.signInWithPassword({ email: email, password: password });
      if (r.error) throw r.error;
      session = r.data.session; rawSet(AUTH_FLAG, email);
      schedule(100);
      return true;
    },
    signOut: async function () {
      var p = pendingCount();
      if (p && !confirm('Há ' + p + ' alterações ainda por enviar ao servidor. Sair mesmo assim?')) return;
      LS.removeItem(AUTH_FLAG);
      if (sb) { try { await sb.auth.signOut(); } catch (e) {} }
      session = null; render();
      window.dispatchEvent(new CustomEvent('hm:signedout'));
    },
    sync: function () { return sync(); },
    pending: pendingCount
  };
  window.HMSync = api;

  initClient();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildPill);
  else buildPill();
})();
