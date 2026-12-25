/* Natillera — ahorro, préstamos y actividades.
   En línea: datos compartidos en Firebase (cambios en vivo para todos); la administración entra con correo y contraseña.
   Sin Firebase configurado y con seed.js al lado: datos en este navegador (localStorage), para pruebas. */
{
  'use strict';

  /* ---------- Datos ---------- */
  const DEMO = new URLSearchParams(location.search).has('demo');
  const KEY = DEMO ? 'natillera.demo.v1' : 'natillera.datos.v1';
  const SESSION = 'natillera.sesion.v1';
  const COLLS = ['socios', 'aportes', 'prestamos', 'actividades'];
  const clone = o => JSON.parse(JSON.stringify(o));
  const DEFAULT_CONFIG = {
    nombre: 'Natillera', cicloInicio: '2026-12', meses: 12, entrega: '2027-11-30', cuotaMensual: 0,
    tasaSocio: 5, tasaParticular: 10, plazoMax: 6, condiciones: [],
    caja: { efectivo: 0, banco: 0, bancoNombre: 'Cuenta Bancolombia' }, adminPin: '1234'
  };
  const empty = () => ({ config: clone(DEFAULT_CONFIG), socios: [], aportes: [], prestamos: [], actividades: [] });

  let db = empty();
  let remote = null;        // base de datos compartida (Firebase)
  let backend = null;       // { db, auth } de firebase.js
  let mode = 'loading';     // loading | remote | local | setup | error
  let authUser = null;      // cuenta con sesión iniciada: { uid, email, admin }
  let isAdmin = false;      // la cuenta está en la colección "admins"
  let offline = !navigator.onLine;

  const safeLS = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* sin almacenamiento */ } }
  };

  function loadLocal() {
    try {
      const raw = safeLS.get(KEY);
      if (raw) return { ...empty(), ...JSON.parse(raw) };
    } catch { /* datos dañados */ }
    return window.NATILLERA_SEED ? clone(window.NATILLERA_SEED) : empty();
  }
  const saveLocal = () => safeLS.set(KEY, JSON.stringify(db));
  const writeFail = () => toast('No se pudo guardar. Revisa la conexión e inténtalo de nuevo.');
  const clean = o => JSON.parse(JSON.stringify(o));

  function put(coll, obj) {
    const i = db[coll].findIndex(x => x.id === obj.id);
    if (i >= 0) db[coll][i] = obj; else db[coll].push(obj);
    if (remote) remote.doc(`${coll}/${obj.id}`).set(clean(obj)).catch(writeFail);
    else saveLocal();
  }
  function del(coll, id) {
    db[coll] = db[coll].filter(x => x.id !== id);
    if (remote) remote.doc(`${coll}/${id}`).delete().catch(writeFail);
    else saveLocal();
  }
  function putConfig() {
    if (remote) { const { adminPin, ...c } = db.config; remote.doc('config/main').set(clean(c)).catch(writeFail); }
    else saveLocal();
  }

  const session = {
    get() {
      if (mode === 'remote') {
        if (isAdmin && !viewAsMember) return { role: 'admin' };
        const id = safeLS.get(SESSION + '.socio');
        return id ? { role: 'socio', socioId: id } : null;
      }
      try { return JSON.parse(safeLS.get(SESSION)); } catch { return null; }
    },
    set(v) {
      if (mode === 'remote') { if (v.role === 'socio') safeLS.set(SESSION + '.socio', v.socioId); return; }
      safeLS.set(SESSION, JSON.stringify(v));
    },
    clear() { safeLS.del(SESSION); safeLS.del(SESSION + '.socio'); }
  };
  let viewAsMember = false;
  let adminForm = false;    // mostrar el ingreso de la administración

  /* Navegación interna (sin rutas en la dirección) */
  let current = 'resumen';
  function go(path) { current = path; route(); window.scrollTo(0, 0); }

  /* ---------- Utilidades ---------- */
  const $ = (s, el = document) => el.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const nf = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
  const money = v => '$' + nf.format(Math.round(v || 0));
  const moneyShort = v => {
    v = Math.round(v || 0);
    if (v >= 1e6) return '$' + (v / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 1 }) + ' M';
    if (v >= 1000) return '$' + (v / 1000).toLocaleString('es-CO', { maximumFractionDigits: 1 }) + ' mil';
    return '$' + nf.format(v);
  };
  const todayISO = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  const parseISO = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d || 1); };
  const toISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fDate = (s, opts = { day: 'numeric', month: 'short', year: 'numeric' }) => s ? parseISO(s).toLocaleDateString('es-CO', opts).replace('.', '') : 'sin fecha';
  const fDateLong = s => fDate(s, { day: 'numeric', month: 'long', year: 'numeric' });
  const sum = (arr, f = x => x) => arr.reduce((a, x) => a + (Number(f(x)) || 0), 0);
  const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;
  const socioById = id => db.socios.find(s => s.id === id);
  const socioName = id => socioById(id)?.nombre ?? '';
  const firstName = n => String(n).split(' ')[0];

  /* ---------- Ciclo de ahorro ---------- */
  function periods() {
    const [y, m] = db.config.cicloInicio.split('-').map(Number);
    return Array.from({ length: db.config.meses }, (_, i) => {
      const d = new Date(y, m - 1 + i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      return {
        key,
        short: d.toLocaleDateString('es-CO', { month: 'short' }).replace('.', ''),
        long: d.toLocaleDateString('es-CO', { month: 'long', year: 'numeric' })
      };
    });
  }
  const currentPeriodKey = () => todayISO().slice(0, 7);
  const aportesDe = id => db.aportes.filter(a => a.socioId === id);
  const totalSocio = id => sum(aportesDe(id), a => a.valor);

  /* ---------- Préstamos ---------- */
  function addPeriod(iso, i, per) {
    const d = parseISO(iso);
    if (per === 'quincenal') d.setDate(d.getDate() + 15 * i);
    else {
      const day = d.getDate();
      d.setDate(1); d.setMonth(d.getMonth() + i);
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(day, last));
    }
    return toISO(d);
  }
  const tieneValor = v => v !== undefined && v !== null && v !== '';
  const cuotaDe = s => (s && Number(s.cuota)) || Number(db.config.cuotaMensual) || 0;
  const tasaDe = s => (s && tieneValor(s.tasa)) ? Number(s.tasa) : Number(db.config.tasaSocio);
  const interesSugerido = (valor, tasa, n, per) => Math.round(valor * (tasa / 100) * (per === 'quincenal' ? n / 2 : n));

  function loan(p) {
    const total = p.valor + p.interesTotal;
    const n = Math.max(1, p.nCuotas);
    const base = Math.ceil(total / n / 100) * 100;
    const pagado = sum(p.pagos, x => x.valor);
    const hoy = todayISO();
    let acum = 0;
    const cuotas = Array.from({ length: n }, (_, i) => {
      const valor = i < n - 1 ? base : total - base * (n - 1);
      const interes = Math.round(valor * p.interesTotal / total);
      acum += valor;
      const fecha = addPeriod(p.primeraCuota, i, p.periodicidad);
      const cubierto = Math.max(0, Math.min(valor, pagado - (acum - valor)));
      const estado = cubierto >= valor ? 'pagada' : fecha < hoy ? 'vencida' : cubierto > 0 ? 'parcial' : 'pendiente';
      return { n: i + 1, fecha, valor, interes, capital: valor - interes, cubierto, estado };
    });
    const saldo = Math.max(0, total - pagado);
    const ratio = total ? Math.min(pagado, total) / total : 0;
    const vencidas = cuotas.filter(c => c.estado === 'vencida');
    return {
      total, pagado, saldo, cuotas, vencidas,
      interesCobrado: Math.round(p.interesTotal * ratio),
      capitalPendiente: Math.round(p.valor * (1 - ratio)),
      proxima: cuotas.find(c => c.estado !== 'pagada'),
      estado: saldo <= 0 ? 'pagado' : vencidas.length ? 'mora' : 'al-dia'
    };
  }
  const estadoLabel = { 'pagado': 'Pagado', 'mora': 'En mora', 'al-dia': 'Al día' };
  const prestatarioNombre = p => p.tipo === 'socio' ? socioName(p.socioId) : p.prestatario;

  /* ---------- Actividades ---------- */
  const esperado = (act, pa) => pa.valor ?? act.valorUnitario * (pa.cantidad || 1);
  const abonado = pa => sum(pa.abonos, a => a.valor);
  const responsableNombre = pa => pa.socioId ? socioName(pa.socioId) : (pa.responsable || 'Sin responsable');
  function actTotals(act) {
    const esp = sum(act.participantes, pa => esperado(act, pa));
    const rec = sum(act.participantes, abonado);
    return { esperado: esp, recaudado: rec, pendiente: Math.max(0, sum(act.participantes, pa => Math.max(0, esperado(act, pa) - abonado(pa)))), neto: rec - (act.costo || 0) };
  }

  /* ---------- Totales del grupo ---------- */
  function totals() {
    const aportes = sum(db.aportes, a => a.valor);
    const ls = db.prestamos.map(loan);
    const intereses = sum(ls, l => l.interesCobrado);
    const prestado = sum(ls, l => l.capitalPendiente);
    const { efectivo, banco } = db.config.caja;
    const debe = aportes + intereses;
    const hay = Number(efectivo) + Number(banco) + prestado;
    return { aportes, intereses, prestado, efectivo, banco, debe, hay, diferencia: hay - debe };
  }

  /* ---------- Render raíz ---------- */
  const app = $('#app');
  const dlg = $('#dlg');
  let firstMemberRender = true;

  function route() {
    if (mode === 'loading') return render(bandIntro('Abriendo la libreta…', ''));
    if (mode === 'setup') return render(viewSetup());
    if (mode === 'error') return render(bandIntro('No se pudo conectar con la base de datos.', `<main id="main" class="login"><p>Revisa la conexión a internet y vuelve a abrir la página. Si el problema sigue, avisa a la administración.</p><button class="btn btn-ink" data-act="reload">Intentar de nuevo</button></main>`));
    if (mode === 'remote' && authUser && !isAdmin && !viewAsMember) return render(viewNotAdmin());
    const s = session.get();
    if (!s) return render(viewLogin(adminForm));
    if (s.role === 'socio') {
      if (!socioById(s.socioId)) { if (db.socios.length) session.clear(); return render(viewLogin()); }
      return render(viewMember(s.socioId, false));
    }
    const [sub, id] = current.split('/');
    const views = {
      resumen: viewResumen, aportes: viewAportes, prestamos: viewPrestamos, prestamo: () => viewPrestamo(id),
      socios: viewSocios, socio: () => viewMember(id, true), actividades: viewActividades,
      actividad: () => viewActividad(id), ajustes: viewAjustes
    };
    render(adminShell(sub || 'resumen', (views[sub] || viewResumen)()));
  }

  // No redibujar mientras alguien escribe en un campo de la página; se hace al salir del campo.
  let renderPending = false;
  function render(html) {
    const a = document.activeElement;
    if (a && app.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && mode === 'remote' && a.type !== 'file') {
      renderPending = true; return;
    }
    renderPending = false;
    app.innerHTML = (offline && mode === 'remote' ? '<p class="offline" role="status">Sin conexión: ves los últimos datos guardados en este teléfono.</p>' : '')
      + html;
    countUp();
  }

  // La cifra grande sube desde cero la primera vez que el socio abre su libreta.
  function countUp() {
    const el = app.querySelector('[data-count]');
    if (!el) return;
    const to = Number(el.dataset.count);
    if (!to || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = nf.format(to); return; }
    const t0 = performance.now(), dur = 1100;
    const step = t => {
      const k = Math.min(1, (t - t0) / dur);
      el.textContent = nf.format(Math.round(to * (1 - Math.pow(1 - k, 3)) / 100) * 100);
      if (k < 1 && el.isConnected) requestAnimationFrame(step); else el.textContent = nf.format(to);
    };
    requestAnimationFrame(step);
  }

  /* ---------- Noche de alumbrado ---------- */
  // Cuerda de bombillos que cuelga en curvas de lado a lado, como los alumbrados de diciembre.
  function alumbrado(tramos = 3, porTramo = 6) {
    let wire = '', bulbs = '', k = 0;
    for (let t = 0; t < tramos; t++) {
      const x0 = t / tramos * 100, x1 = (t + 1) / tramos * 100;
      wire += `M${x0} 3 Q${(x0 + x1) / 2} 43 ${x1} 3 `;
      for (let j = 1; j <= porTramo; j++) {
        const u = j / (porTramo + 1);
        const x = x0 + (x1 - x0) * u, y = 3 + 40 * u * (1 - u);
        bulbs += `<i class="bulb c-${k % 6}" style="left:${x.toFixed(2)}%; top:${y.toFixed(1)}px; --d:${(k * 0.37 % 2.6).toFixed(2)}s"></i>`;
        k++;
      }
    }
    return `<div class="alumbrado" aria-hidden="true"><svg viewBox="0 0 100 40" preserveAspectRatio="none"><path d="${wire}"/></svg>${bulbs}</div>`;
  }
  const luces = alumbrado();
  const lucesCortas = alumbrado(2, 6);
  const trim = '<div class="trim" aria-hidden="true"></div>';

  // Lo que está pasando en el diciembre colombiano; el resto del año, cuánto falta para la entrega.
  function temporada() {
    const hoy = new Date(), m = hoy.getMonth() + 1, d = hoy.getDate();
    if (m === 12 && d === 7) return 'Hoy es la noche de velitas.';
    if (m === 12 && d === 8) return 'Día de las velitas y de la Inmaculada.';
    if (m === 12 && d >= 16 && d <= 23) return `Hoy va el día ${d - 15} de la novena de aguinaldos.`;
    if (m === 12 && d === 24) return 'Nochebuena: último día de la novena.';
    if (m === 12 && d === 25) return '¡Feliz Navidad!';
    if (m === 12 && d === 31) return '¡Feliz año nuevo para toda la natillera!';
    if (m === 1 && d === 1) return '¡Feliz año nuevo!';
    const ent = db.config.entrega ? new Date(db.config.entrega + 'T12:00:00') : null;
    if (ent) {
      const dias = Math.ceil((ent - hoy) / 864e5);
      if (dias > 1) return `Faltan ${nf.format(dias)} días para la entrega del ahorro.`;
      if (dias === 1) return 'Mañana es la entrega del ahorro.';
      if (dias === 0) return 'Hoy es la entrega del ahorro.';
    }
    if (m === 12) return 'Diciembre: tiempo de natilla y buñuelos.';
    return '';
  }

  function bandIntro(lede, after) {
    const tmp = temporada();
    return `<header class="band login-band">${luces}<div class="band-in">
        <div class="login-mark" aria-hidden="true">${farolSVG(true)}</div>
        ${tmp ? `<p class="temporada">${tmp}</p>` : ''}
        <h1 class="login-title">${esc(db.config.nombre)}</h1>
        <p class="login-lede">${lede}</p>
      </div>${trim}</header>${after}`;
  }

  function viewSetup() {
    return bandIntro('La página ya está en línea. Falta conectarla con la base de datos.', `
    <main id="main" class="page">
      <section class="setup-call">
        <h2>Conectar la base de datos</h2>
        <ol class="steps">
          <li>Crea un proyecto en la consola de Firebase con la cuenta de Google de la administración.</li>
          <li>Activa Firestore Database y, en Authentication, el ingreso con correo y contraseña.</li>
          <li>Registra una app web y copia su <code>firebaseConfig</code> en el archivo <code>firebase-config.js</code> del repositorio.</li>
          <li>Pega las reglas de <code>firestore.rules</code> en Firestore, pestaña Reglas.</li>
        </ol>
        <p class="sec-note">El paso a paso completo está en el archivo LEEME.md del repositorio.</p>
      </section>
    </main>`);
  }

  function viewNotAdmin() {
    return bandIntro('Esta cuenta todavía no administra la natillera.', `
    <main id="main" class="login">
      <p>Entraste como <strong>${esc(authUser.email)}</strong>. Para darle permiso, en la consola de Firebase abre Firestore y crea un documento en la colección <strong>admins</strong> cuyo ID sea este código:</p>
      <div class="uid-box"><code>${esc(authUser.uid)}</code><button class="btn-mini" data-act="copy-uid">Copiar</button></div>
      <p class="sec-note">El documento puede llevar un solo campo, por ejemplo <code>nombre</code>. Cuando exista, recarga esta página.</p>
      <div class="row-actions">
        <button class="btn btn-ink" data-act="reload">Ya lo creé, recargar</button>
        <button class="btn btn-line" data-act="view-member">Ver como socio</button>
        <button class="btn-link" data-act="signout">Cerrar sesión</button>
      </div>
    </main>`);
  }

  /* ---------- Ingreso ---------- */
  function viewLogin(admin = false) {
    const opts = db.socios.filter(s => s.activo).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
      .map(s => `<option value="${s.id}">${esc(s.nombre)}</option>`).join('');
    const lede = 'Lo que ahorramos en el año, para el diciembre. Tu ahorro, tus préstamos y las condiciones del grupo, al día.';
    if (mode === 'remote') return bandIntro(lede, `
    <main id="main" class="login">
      ${admin ? `
      <form class="login-form" data-form="login-admin">
        <label for="email">Correo de la administración</label>
        <input id="email" name="email" type="email" autocomplete="username" required>
        <label for="pass">Contraseña</label>
        <input id="pass" name="pass" type="password" autocomplete="current-password" required>
        <p class="form-error" id="login-error" role="alert"></p>
        <button class="btn btn-ink" type="submit">Entrar a la administración</button>
        <button class="btn-link" type="button" data-act="reset-pass">Olvidé la contraseña</button>
        <button class="btn-link" type="button" data-act="login-socio">Volver al ingreso de socios</button>
      </form>`
      : db.socios.length ? `
      <form class="login-form" data-form="login" autocomplete="off">
        <label for="socio">Tu nombre</label>
        <select id="socio" name="socio" required><option value="">Elige tu nombre</option>${opts}</select>
        <p class="form-error" id="login-error" role="alert"></p>
        <button class="btn btn-ink" type="submit">Ver mi ahorro</button>
        ${isAdmin ? '<button class="btn-link" type="button" data-act="back-admin">Volver a la administración</button>' : '<button class="btn-link" type="button" data-act="login-admin">Soy de la administración</button>'}
      </form>
      <p class="login-help">Este teléfono recordará tu nombre. Los cambios que haga la administración aparecen aquí al instante.</p>`
      : `<p class="empty">Todavía no hay socios registrados.</p>
        <button class="btn-link" type="button" data-act="login-admin">Soy de la administración</button>`}
    </main>`);
    return bandIntro(lede, `
    <main id="main" class="login">
      ${admin ? `
      <form class="login-form" data-form="login-admin" autocomplete="off">
        <label for="pin">Clave de administración</label>
        <input id="pin" name="pin" type="password" inputmode="numeric" required autofocus>
        <p class="form-error" id="login-error" role="alert"></p>
        <button class="btn btn-ink" type="submit">Entrar a la administración</button>
        <button class="btn-link" type="button" data-act="login-socio">Volver al ingreso de socios</button>
      </form>` : `
      <form class="login-form" data-form="login" autocomplete="off">
        <label for="socio">Tu nombre</label>
        <select id="socio" name="socio" required><option value="">Elige tu nombre</option>${opts}</select>
        <label for="pin">Tu clave de 4 números</label>
        <input id="pin" name="pin" type="password" inputmode="numeric" maxlength="8" required>
        <p class="form-error" id="login-error" role="alert"></p>
        <button class="btn btn-ink" type="submit">Ver mi ahorro</button>
        <button class="btn-link" type="button" data-act="login-admin">Soy de la administración</button>
      </form>`}
      <p class="login-help">¿No sabes tu clave? Pídela a quien lleva la natillera.</p>
    </main>`);
  }

  /* ---------- Farol de velitas ---------- */
  function farolSVG(prendido) {
    return `<svg viewBox="0 0 60 84" class="farol-svg" aria-hidden="true">
      <path class="f-asa" d="M22 12 Q30 1 38 12"/>
      <rect class="f-tapa" x="19" y="11" width="22" height="6" rx="2"/>
      <path class="f-cuerpo" d="M16 17 H44 Q50 40 44 63 H16 Q10 40 16 17 Z"/>
      <path class="f-costilla" d="M23 17 Q20 40 23 63 M30 17 V63 M37 17 Q40 40 37 63"/>
      ${prendido ? `<ellipse class="f-luz" cx="30" cy="42" rx="11" ry="15"/><ellipse class="f-luz2" cx="30" cy="43" rx="6" ry="9"/>
      <path class="f-llama" d="M30 33 Q35 41 30 47 Q25 41 30 33 Z"/>` : ''}
      <rect class="f-tapa" x="19" y="63" width="22" height="6" rx="2"/>
      <path class="f-borla" d="M30 69 V78"/>
    </svg>`;
  }

  /* ---------- Vista del socio (y del admin viendo a un socio) ---------- */
  function viewMember(id, asAdmin) {
    const s = socioById(id);
    if (!s) return `<main id="main" class="page"><p>No encontramos ese socio.</p><a href="#" data-go="socios">Volver a socios</a></main>`;
    const ps = periods();
    const mine = aportesDe(id);
    const total = sum(mine, a => a.valor);
    const cur = currentPeriodKey();
    const animate = !asAdmin && firstMemberRender;
    firstMemberRender = false;

    const card = ps.map((p, i) => {
      const v = sum(mine.filter(a => a.periodo === p.key), a => a.valor);
      const meta = cuotaDe(s);
      const past = p.key < cur;
      const cls = v > 0 ? (meta && v < meta ? 'is-stamped is-partial' : 'is-stamped') : past ? 'is-missing' : '';
      const rot = ((i * 37) % 9) - 4;
      const label = v > 0 ? `${p.long}: ${money(v)}${meta && v < meta ? ', abono parcial' : ''}` : past ? `${p.long}: sin aporte` : `${p.long}: por pagar`;
      const tag = asAdmin ? 'button' : 'div';
      return `<${tag} class="cell ${cls} ink-${i % 3} ${p.key === cur ? 'is-now' : ''}" ${asAdmin ? `type="button" data-act="aporte-cell" data-socio="${id}" data-periodo="${p.key}"` : 'role="listitem"'} aria-label="${esc(label)}" style="--rot:${rot}deg; --i:${i}">
        <span class="cell-month">${esc(p.short)}</span>
        <span class="cell-stamp">${farolSVG(v > 0)}</span>
        ${v > 0 ? `<span class="cell-amt">${esc(moneyShort(v))}</span>` : ''}
      </${tag}>`;
    }).join('');

    const movs = [...mine].sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '')).map(a => `
      <li class="ledger-row">
        <span class="ledger-date">${fDate(a.fecha)}</span>
        <span class="ledger-desc">Aporte de ${esc(ps.find(p => p.key === a.periodo)?.long ?? a.periodo)}</span>
        <span class="ledger-amt">${money(a.valor)}</span>
        ${asAdmin ? `<button class="icon-btn" data-act="del-aporte" data-id="${a.id}" aria-label="Borrar aporte de ${money(a.valor)} del ${fDate(a.fecha)}">${icon('x')}</button>` : ''}
      </li>`).join('');

    const propios = db.prestamos.filter(p => p.tipo === 'socio' && p.socioId === id);
    const respaldos = db.prestamos.filter(p => p.codeudorId === id && !(p.tipo === 'socio' && p.socioId === id));
    const acts = db.actividades.map(act => ({ act, rows: act.participantes.filter(pa => pa.socioId === id) })).filter(x => x.rows.length);
    const t = totals();
    const pctDelGrupo = t.aportes ? Math.round(total / t.aportes * 100) : 0;

    const sellados = ps.filter(p => mine.some(a => a.periodo === p.key && a.valor > 0)).length;
    const hero = `
      <section class="hero" aria-labelledby="hero-h">
        ${!asAdmin && temporada() ? `<p class="temporada">${temporada()}</p>` : ''}
        <p class="hero-hello" id="hero-h">${asAdmin ? `Socio ${s.numero}, ${esc(s.nombre)}${s.activo ? '' : ' (retirado)'}` : `Hola, ${esc(firstName(s.nombre))}. Llevas ahorrado`}</p>
        <p class="hero-amount" aria-label="${money(total)}" style="--len:${(nf.format(Math.round(total)).length + 0.6).toFixed(1)}"><span class="cur" aria-hidden="true">$</span><span aria-hidden="true" ${animate ? `data-count="${Math.round(total)}"` : ''}>${animate ? '0' : nf.format(Math.round(total))}</span></p>
        <div class="hero-progress" role="img" aria-label="${sellados} de ${ps.length} meses con aporte">${ps.map(p => `<i class="${mine.some(a => a.periodo === p.key && a.valor > 0) ? 'on' : ''}"></i>`).join('')}</div>
        <p class="hero-note">${total > 0
          ? `${plural(sellados, 'farol prendido', 'faroles prendidos')} de ${ps.length}, en ${plural(mine.length, 'aporte', 'aportes')}. ${asAdmin ? 'El ahorro' : 'Tu ahorro'} se entrega el <strong>${fDateLong(db.config.entrega)}</strong>.`
          : `Aún no hay aportes en este ciclo. Cuando se registre el primero se prende su farol.`}
          ${s.intereses ? `<br>Además ${asAdmin ? 'le' : 'te'} corresponden <strong>${money(s.intereses)}</strong> de intereses.` : ''}</p>
      </section>`;

    const head = asAdmin
      ? `<div class="admin-member-bar">
          <a class="btn-link" href="#" data-go="socios">${icon('back')} Socios</a>
          <div class="row-actions">
            <button class="btn btn-line" data-act="edit-socio" data-id="${id}">Editar datos</button>
            <button class="btn btn-ink" data-act="new-aporte" data-socio="${id}">Registrar aporte</button>
          </div>
        </div>
        <div class="band is-inset">${lucesCortas}<div class="band-in">${hero}</div>${trim}</div>`
      : `<header class="band">${luces}<div class="band-in">
          <div class="top-row">
            <span class="brand">${esc(db.config.nombre)}</span>
            <span class="row-actions">
              ${isAdmin ? '<button class="btn-link" data-act="back-admin">Administración</button>' : ''}
              <button class="btn-link" data-act="logout">${mode === 'remote' ? 'No soy yo' : 'Salir'}</button>
            </span>
          </div>
          ${hero}
        </div>${trim}</header>`;

    return `
    ${asAdmin ? '<div class="is-admin-view">' : '<main id="main" class="member">'}
    ${head}
    <div class="${asAdmin ? '' : 'page'}">
    <section class="libreta ${animate ? 'animate' : ''}" aria-labelledby="lib-h">
      <div class="sheet">
        <div class="sheet-head">
          <h2 id="lib-h">Un farol por cada mes, de ${esc(ps[0].long)} a ${esc(ps[ps.length - 1].long)}</h2>
          ${asAdmin ? '<p class="sec-note">Toca un mes para registrar o borrar aportes.</p>' : ''}
        </div>
        <div class="stamp-card ${animate ? 'animate' : ''}" role="list">${card}</div>
      </div>
      <p class="legend"><span class="lg-item"><span class="lg lg-ok"></span> Farol prendido: mes pagado</span> <span class="lg-item"><span class="lg lg-miss"></span> Apagado: mes pasado sin aporte</span></p>
    </section>

    <section aria-labelledby="mov-h">
      <h2 id="mov-h">Movimientos</h2>
      ${movs ? `<ul class="ledger">${movs}</ul>` : `<p class="empty">Todavía no hay movimientos.</p>`}
    </section>

    <section aria-labelledby="pre-h">
      <h2 id="pre-h">Préstamos</h2>
      ${propios.length || respaldos.length ? '' : `<p class="empty">No tienes préstamos ni respaldas a nadie. Si necesitas uno, habla con la administración; abajo están las condiciones.</p>`}
      ${propios.length ? `<h3 class="sub-h">Tus préstamos</h3>${propios.map(p => loanCard(p, asAdmin)).join('')}` : ''}
      ${respaldos.length ? `<h3 class="sub-h">Préstamos que respaldas como codeudor</h3>
        <p class="sec-note">Si la persona no paga, respondes por el saldo.</p>${respaldos.map(p => loanCard(p, asAdmin)).join('')}` : ''}
    </section>

    ${acts.length ? `<section aria-labelledby="act-h">
      <h2 id="act-h">Actividades a tu cargo</h2>
      ${acts.map(({ act, rows }) => {
        const pend = sum(rows, pa => Math.max(0, esperado(act, pa) - abonado(pa)));
        return `<details class="fold">
          <summary><span>${esc(act.nombre)}, ${fDate(act.fecha)}</span><span class="${pend ? 'txt-red' : 'txt-ok'}">${pend ? `Faltan ${money(pend)}` : 'Todo pagado'}</span></summary>
          <ul class="ledger">${rows.map(pa => {
            const f = Math.max(0, esperado(act, pa) - abonado(pa));
            return `<li class="ledger-row"><span class="ledger-desc">${esc(pa.nombre)}${pa.cantidad > 1 ? ` (${pa.cantidad})` : ''}</span><span class="ledger-date">${money(abonado(pa))} de ${money(esperado(act, pa))}</span><span class="ledger-amt ${f ? 'txt-red' : 'txt-ok'}">${f ? `debe ${money(f)}` : 'pagó'}</span></li>`;
          }).join('')}</ul>
        </details>`;
      }).join('')}
    </section>` : ''}

    <section aria-labelledby="grp-h" class="group">
      <h2 id="grp-h">La natillera hoy</h2>
      <dl class="facts">
        <div><dt>Ahorro de todos los socios</dt><dd>${money(t.aportes)}</dd></div>
        <div><dt>Intereses cobrados en préstamos</dt><dd>${money(t.intereses)}</dd></div>
        <div><dt>Tu parte del ahorro total</dt><dd>${pctDelGrupo} %</dd></div>
      </dl>
    </section>

    ${condicionesHTML(s, asAdmin)}
    ${asAdmin ? '' : '<p class="foot">Los datos los registra la administración de la natillera.</p>'}
    </div>
    ${asAdmin ? '</div>' : '</main>'}`;
  }

  function condicionesHTML(s, asAdmin) {
    const c = db.config;
    const cuota = cuotaDe(s);
    return `<section aria-labelledby="cond-h" class="conditions">
      <h2 id="cond-h">Condiciones</h2>
      <div class="cond-grid">
        ${s ? `<div class="cond-num"><span class="big">${cuota ? moneyShort(cuota) : 'Libre'}</span><span>${asAdmin ? 'su' : 'tu'} cuota mensual</span></div>` : ''}
        <div class="cond-num"><span class="big">${s ? tasaDe(s) : c.tasaSocio} %</span><span>interés mensual si ${s ? (asAdmin ? 'pide' : 'pides') : 'un socio pide'} un préstamo</span></div>
        <div class="cond-num"><span class="big">${c.tasaParticular} %</span><span>interés mensual para particulares</span></div>
        <div class="cond-num"><span class="big">${c.plazoMax}</span><span>cuotas como máximo</span></div>
      </div>
      <ul class="cond-list">${c.condiciones.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
    </section>`;
  }

  function loanCard(p, asAdmin) {
    const L = loan(p);
    const ticks = L.cuotas.map(c => `<span class="tick tick-${c.estado}" title="Cuota ${c.n}: ${money(c.valor)}, ${fDate(c.fecha)}, ${c.estado}"></span>`).join('');
    const pag = L.cuotas.filter(c => c.estado === 'pagada').length;
    const inner = `
      <div class="loan-top">
        <div>
          <p class="loan-who">${esc(prestatarioNombre(p))}</p>
          <p class="loan-meta">${money(p.valor)} prestados el ${fDate(p.fecha)}${p.codeudorId && !(p.tipo === 'socio' && p.codeudorId === p.socioId) ? `. Codeudor: ${esc(socioName(p.codeudorId))}` : ''}</p>
        </div>
        <span class="badge badge-${L.estado}">${estadoLabel[L.estado]}</span>
      </div>
      <div class="ticks" aria-label="${pag} de ${L.cuotas.length} cuotas pagadas">${ticks}</div>
      <dl class="loan-nums">
        <div><dt>Saldo</dt><dd>${money(L.saldo)}</dd></div>
        <div><dt>${L.proxima ? (L.proxima.estado === 'vencida' ? 'Cuota vencida' : 'Próxima cuota') : 'Pagado'}</dt>
          <dd class="${L.proxima?.estado === 'vencida' ? 'txt-red' : ''}">${L.proxima ? `${money(L.proxima.valor - L.proxima.cubierto)}, ${fDate(L.proxima.fecha)}` : `${fDate(p.pagos.at(-1)?.fecha)}`}</dd></div>
      </dl>`;
    if (asAdmin) return `<a class="loan" href="#" data-go="prestamo/${p.id}">${inner}</a>`;
    return `<details class="loan fold">
      <summary class="loan-sum">${inner}<span class="loan-more">Ver cuotas</span></summary>
      ${scheduleTable(p, L)}
    </details>`;
  }

  function scheduleTable(p, L) {
    return `<div class="table-wrap"><table class="sched">
      <caption class="sr">Cuotas del préstamo de ${esc(prestatarioNombre(p))}</caption>
      <thead><tr><th scope="col">Cuota</th><th scope="col">Fecha</th><th scope="col" class="num">Capital</th><th scope="col" class="num">Interés</th><th scope="col" class="num">Valor</th><th scope="col">Estado</th></tr></thead>
      <tbody>${L.cuotas.map(c => `<tr class="row-${c.estado}"><td>${c.n}</td><td>${fDate(c.fecha)}</td><td class="num">${money(c.capital)}</td><td class="num">${money(c.interes)}</td><td class="num">${money(c.valor)}</td><td>${{ pagada: 'Pagada', vencida: 'Vencida', parcial: `Abonado ${money(c.cubierto)}`, pendiente: 'Pendiente' }[c.estado]}</td></tr>`).join('')}</tbody>
      <tfoot><tr><th scope="row" colspan="2">Total</th><td class="num">${money(p.valor)}</td><td class="num">${money(p.interesTotal)}</td><td class="num">${money(L.total)}</td><td></td></tr></tfoot>
    </table></div>`;
  }

  /* ---------- Administración ---------- */
  function adminShell(active, body) {
    const tabs = [['resumen', 'Resumen'], ['aportes', 'Aportes'], ['prestamos', 'Préstamos'], ['socios', 'Socios'], ['actividades', 'Actividades'], ['ajustes', 'Ajustes']];
    const map = { socio: 'socios', prestamo: 'prestamos', actividad: 'actividades' };
    const cur = map[active] || active;
    return `<header class="band admin-band">${luces}<div class="band-in">
      <div class="top-row">
        <span class="brand">${esc(db.config.nombre)} <span class="brand-role">administración</span></span>
        <span class="row-actions">${mode === 'remote'
          ? '<button class="btn-link" data-act="view-member">Ver como socio</button><button class="btn-link" data-act="signout">Cerrar sesión</button>'
          : '<button class="btn-link" data-act="logout">Salir</button>'}</span>
      </div>
      <nav class="tabs" aria-label="Secciones">${tabs.map(([k, l]) => `<a href="#" data-go="${k}" ${k === cur ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</nav>
    </div>${trim}</header>
    <main id="main" class="page admin">${body}</main>`;
  }

  function viewResumen() {
    const t = totals();
    const ps = periods();
    const cur = currentPeriodKey();
    const curP = ps.find(p => p.key === cur) || ps[0];
    const activos = db.socios.filter(s => s.activo);
    const pagaron = activos.filter(s => db.aportes.some(a => a.socioId === s.id && a.periodo === curP.key));
    const hoy = todayISO();
    const en7 = toISO(new Date(parseISO(hoy).getTime() + 7 * 864e5));
    const alertas = db.prestamos.flatMap(p => {
      const L = loan(p);
      return L.cuotas.filter(c => c.estado === 'vencida' || (c.estado !== 'pagada' && c.fecha <= en7)).map(c => ({ p, c }));
    }).sort((a, b) => a.c.fecha.localeCompare(b.c.fecha));
    const cuadra = t.diferencia === 0;

    return `
    <h1 class="page-h">Resumen</h1>
    ${db.socios.length ? '' : `<section class="setup-call">
      <h2>La natillera está vacía</h2>
      <p>Para empezar con los datos del Excel, ve a Ajustes, toca “Cargar una copia” y elige el archivo <strong>datos-iniciales.json</strong>. También puedes agregar socios uno por uno en Socios.</p>
      <a class="btn btn-ink" href="#" data-go="ajustes">Ir a Ajustes</a>
    </section>`}
    <section class="cuadre" aria-labelledby="cu-h">
      <div class="sec-head"><h2 id="cu-h">Cuadre de caja</h2><button class="btn btn-line" data-act="edit-caja">Actualizar efectivo y banco</button></div>
      <div class="cuadre-cols">
        <dl class="ledger-dl">
          <div><dt>Aportes de socios</dt><dd>${money(t.aportes)}</dd></div>
          <div><dt>Intereses cobrados</dt><dd>${money(t.intereses)}</dd></div>
          <div class="sumline"><dt>Debe haber</dt><dd>${money(t.debe)}</dd></div>
        </dl>
        <dl class="ledger-dl">
          <div><dt>Efectivo</dt><dd>${money(t.efectivo)}</dd></div>
          <div><dt>${esc(db.config.caja.bancoNombre)}</dt><dd>${money(t.banco)}</dd></div>
          <div><dt>Prestado (capital por cobrar)</dt><dd>${money(t.prestado)}</dd></div>
          <div class="sumline"><dt>Hay</dt><dd>${money(t.hay)}</dd></div>
        </dl>
      </div>
      <p class="cuadre-result ${cuadra ? 'ok' : 'bad'}">${cuadra ? 'La caja cuadra.' : `Diferencia de ${money(Math.abs(t.diferencia))}: ${t.diferencia > 0 ? 'hay más dinero del que está registrado' : 'falta dinero frente a lo registrado'}.`}</p>
    </section>

    <section aria-labelledby="al-h">
      <h2 id="al-h">Cuotas de préstamos para revisar</h2>
      ${alertas.length ? `<ul class="ledger">${alertas.map(({ p, c }) => `<li class="ledger-row">
        <span class="ledger-date ${c.estado === 'vencida' ? 'txt-red' : ''}">${fDate(c.fecha)}</span>
        <a class="ledger-desc" href="#" data-go="prestamo/${p.id}">${esc(prestatarioNombre(p))}, cuota ${c.n}</a>
        <span class="ledger-amt">${money(c.valor - c.cubierto)}</span></li>`).join('')}</ul>`
        : '<p class="empty">No hay cuotas vencidas ni por vencer esta semana.</p>'}
    </section>

    <section aria-labelledby="mes-h">
      <div class="sec-head"><h2 id="mes-h">Aportes de ${esc(curP.long)}</h2><a class="btn btn-ink" href="#" data-go="aportes">Abrir planilla</a></div>
      <p class="meter-text"><strong>${pagaron.length}</strong> de ${activos.length} socios ya aportaron.</p>
      <div class="meter" role="img" aria-label="${pagaron.length} de ${activos.length}"><span style="width:${activos.length ? pagaron.length / activos.length * 100 : 0}%"></span></div>
    </section>`;
  }

  function viewAportes() {
    const ps = periods();
    const cur = currentPeriodKey();
    const socios = [...db.socios].sort((a, b) => a.numero - b.numero);
    const rows = socios.map(s => {
      const cells = ps.map(p => {
        const v = sum(db.aportes.filter(a => a.socioId === s.id && a.periodo === p.key), a => a.valor);
        return `<td class="${p.key === cur ? 'col-now' : ''}"><button class="pcell ${v ? 'has' : p.key < cur ? 'miss' : ''}" data-act="aporte-cell" data-socio="${s.id}" data-periodo="${p.key}" aria-label="${esc(s.nombre)}, ${esc(p.long)}: ${v ? money(v) : 'sin aporte'}">${v ? moneyShort(v).replace('$', '') : '·'}</button></td>`;
      }).join('');
      return `<tr class="${s.activo ? '' : 'inactive'}"><th scope="row"><a href="#" data-go="socio/${s.id}"><span class="num-badge">${s.numero}</span>${esc(s.nombre)}</a></th>${cells}<td class="num tot">${money(totalSocio(s.id))}</td></tr>`;
    }).join('');
    const colTot = ps.map(p => `<td class="num">${moneyShort(sum(db.aportes.filter(a => a.periodo === p.key), a => a.valor))}</td>`).join('');
    return `
    <div class="sec-head"><h1 class="page-h">Planilla de aportes</h1><button class="btn btn-ink" data-act="new-aporte">Registrar aporte</button></div>
    <p class="sec-note">Toca una casilla para registrar o corregir el aporte de ese mes. Valores en miles de pesos.</p>
    <div class="table-wrap planilla-wrap"><table class="planilla">
      <thead><tr><th scope="col">Socio</th>${ps.map(p => `<th scope="col" class="${p.key === cur ? 'col-now' : ''}">${esc(p.short)}</th>`).join('')}<th scope="col" class="num">Total</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><th scope="row">Total</th>${colTot}<td class="num tot">${money(sum(db.aportes, a => a.valor))}</td></tr></tfoot>
    </table></div>`;
  }

  function viewSocios() {
    const socios = [...db.socios].sort((a, b) => a.numero - b.numero);
    return `
    <div class="sec-head"><h1 class="page-h">Socios</h1><div class="row-actions"><button class="btn btn-line" data-act="cuotas">Cuotas e intereses</button><button class="btn btn-ink" data-act="edit-socio">Agregar socio</button></div></div>
    <ul class="ledger socios">${socios.map(s => {
      const ps = db.prestamos.filter(p => (p.tipo === 'socio' && p.socioId === s.id) || p.codeudorId === s.id).filter(p => loan(p).estado !== 'pagado');
      const cuota = cuotaDe(s);
      const info = [cuota ? `Cuota ${moneyShort(cuota)}` : 'Cuota libre', `${tasaDe(s)} %`, ps.length ? plural(ps.length, 'préstamo activo', 'préstamos activos') : ''].filter(Boolean).join(', ');
      return `<li class="ledger-row ${s.activo ? '' : 'inactive'}">
        <span class="num-badge">${s.numero}</span>
        <a class="ledger-desc" href="#" data-go="socio/${s.id}">${esc(s.nombre)}${s.activo ? '' : ' (retirado)'}</a>
        <span class="ledger-date">${info}</span>
        <span class="ledger-amt">${money(totalSocio(s.id))}</span>
      </li>`;
    }).join('')}</ul>`;
  }

  function viewPrestamos() {
    const list = [...db.prestamos].sort((a, b) => {
      const o = { mora: 0, 'al-dia': 1, pagado: 2 };
      return o[loan(a).estado] - o[loan(b).estado] || b.fecha.localeCompare(a.fecha);
    });
    const ls = db.prestamos.map(loan);
    return `
    <div class="sec-head"><h1 class="page-h">Préstamos</h1><button class="btn btn-ink" data-act="edit-prestamo">Nuevo préstamo</button></div>
    <dl class="facts">
      <div><dt>Capital por cobrar</dt><dd>${money(sum(ls, l => l.capitalPendiente))}</dd></div>
      <div><dt>Intereses cobrados</dt><dd>${money(sum(ls, l => l.interesCobrado))}</dd></div>
      <div><dt>En mora</dt><dd class="${ls.some(l => l.estado === 'mora') ? 'txt-red' : ''}">${ls.filter(l => l.estado === 'mora').length}</dd></div>
    </dl>
    ${list.length ? list.map(p => loanCard(p, true)).join('') : '<p class="empty">Aún no hay préstamos. Crea el primero con “Nuevo préstamo”.</p>'}`;
  }

  function viewPrestamo(id) {
    const p = db.prestamos.find(x => x.id === id);
    if (!p) return '<p>No encontramos ese préstamo.</p><a href="#" data-go="prestamos">Volver a préstamos</a>';
    const L = loan(p);
    return `
    <div class="admin-member-bar">
      <a class="btn-link" href="#" data-go="prestamos">${icon('back')} Préstamos</a>
      <div class="row-actions">
        <button class="btn btn-line" data-act="edit-prestamo" data-id="${p.id}">Editar</button>
        ${L.saldo > 0 ? `<button class="btn btn-ink" data-act="new-pago" data-id="${p.id}">Registrar pago</button>` : ''}
      </div>
    </div>
    <h1 class="page-h">${esc(prestatarioNombre(p))} <span class="badge badge-${L.estado}">${estadoLabel[L.estado]}</span></h1>
    <p class="sec-note">${p.tipo === 'socio' ? 'Socio' : 'Particular'}${p.codeudorId ? `, respaldado por ${esc(socioName(p.codeudorId))}` : ''}. Prestado el ${fDateLong(p.fecha)}, ${plural(p.nCuotas, 'cuota', 'cuotas')} ${p.periodicidad === 'quincenal' ? 'quincenales' : 'mensuales'} al ${p.tasa} % mensual.</p>
    <dl class="facts">
      <div><dt>Prestado</dt><dd>${money(p.valor)}</dd></div>
      <div><dt>Total a pagar</dt><dd>${money(L.total)}</dd></div>
      <div><dt>Pagado</dt><dd>${money(L.pagado)}</dd></div>
      <div><dt>Saldo</dt><dd class="${L.estado === 'mora' ? 'txt-red' : ''}">${money(L.saldo)}</dd></div>
    </dl>
    <h2>Cuotas</h2>
    ${scheduleTable(p, L)}
    <h2>Pagos recibidos</h2>
    ${p.pagos.length ? `<ul class="ledger">${p.pagos.map(x => `<li class="ledger-row"><span class="ledger-date">${fDate(x.fecha)}</span><span class="ledger-desc">${esc(x.nota || 'Pago')}</span><span class="ledger-amt">${money(x.valor)}</span><button class="icon-btn" data-act="del-pago" data-loan="${p.id}" data-id="${x.id}" aria-label="Borrar pago de ${money(x.valor)}">${icon('x')}</button></li>`).join('')}</ul>` : '<p class="empty">Aún no hay pagos. Usa “Registrar pago” cuando entre una cuota.</p>'}
    ${p.nota ? `<p class="sec-note">Nota: ${esc(p.nota)}</p>` : ''}`;
  }

  function viewActividades() {
    return `
    <div class="sec-head"><h1 class="page-h">Actividades</h1><button class="btn btn-ink" data-act="edit-actividad">Nueva actividad</button></div>
    <p class="sec-note">Rifas, almuerzos, paseos: lo que se recauda aparte del ahorro.</p>
    ${db.actividades.length ? `<ul class="ledger">${[...db.actividades].sort((a, b) => b.fecha.localeCompare(a.fecha)).map(act => {
      const t = actTotals(act);
      return `<li class="ledger-row act-row">
        <a class="ledger-desc" href="#" data-go="actividad/${act.id}"><strong>${esc(act.nombre)}</strong><br><span class="muted">${fDateLong(act.fecha)}, ${plural(act.participantes.length, 'registro', 'registros')}</span></a>
        <span class="ledger-date">${t.pendiente ? `<span class="txt-red">Faltan ${money(t.pendiente)}</span>` : 'Todo recaudado'}</span>
        <span class="ledger-amt">${money(t.recaudado)}</span></li>`;
    }).join('')}</ul>` : '<p class="empty">No hay actividades. Crea una para llevar quién pagó y quién debe.</p>'}`;
  }

  function viewActividad(id) {
    const act = db.actividades.find(a => a.id === id);
    if (!act) return '<p>No encontramos esa actividad.</p><a href="#" data-go="actividades">Volver</a>';
    const t = actTotals(act);
    const rows = act.participantes.map(pa => {
      const e = esperado(act, pa), ab = abonado(pa), f = e - ab;
      return `<tr>
        <th scope="row">${esc(pa.nombre)}${pa.cantidad > 1 ? ` <span class="muted">×${pa.cantidad}</span>` : ''}</th>
        <td>${esc(responsableNombre(pa))}</td>
        <td class="num">${money(e)}</td>
        <td class="num">${money(ab)} ${pa.abonos.length > 1 ? `<span class="muted">(${pa.abonos.length})</span>` : ''}</td>
        <td class="num ${f > 0 ? 'txt-red' : 'txt-ok'}">${f > 0 ? money(f) : 'Pagó'}</td>
        <td class="row-actions-cell">
          ${f > 0 ? `<button class="btn-mini" data-act="new-abono" data-act-id="${act.id}" data-id="${pa.id}">Abono</button>` : ''}
          <button class="btn-mini" data-act="edit-participante" data-act-id="${act.id}" data-id="${pa.id}">Editar</button>
        </td></tr>`;
    }).join('');
    return `
    <div class="admin-member-bar">
      <a class="btn-link" href="#" data-go="actividades">${icon('back')} Actividades</a>
      <div class="row-actions">
        <button class="btn btn-line" data-act="edit-actividad" data-id="${act.id}">Editar actividad</button>
        <button class="btn btn-ink" data-act="edit-participante" data-act-id="${act.id}">Agregar persona</button>
      </div>
    </div>
    <h1 class="page-h">${esc(act.nombre)}</h1>
    <p class="sec-note">${fDateLong(act.fecha)}. Valor por persona o unidad: ${money(act.valorUnitario)}.</p>
    <dl class="facts">
      <div><dt>Debe entrar</dt><dd>${money(t.esperado)}</dd></div>
      <div><dt>Recaudado</dt><dd>${money(t.recaudado)}</dd></div>
      <div><dt>Falta</dt><dd class="${t.pendiente ? 'txt-red' : ''}">${money(t.pendiente)}</dd></div>
      ${act.costo ? `<div><dt>Ganancia (menos ${money(act.costo)} de costos)</dt><dd>${money(t.neto)}</dd></div>` : ''}
    </dl>
    <div class="table-wrap"><table class="sched act-table">
      <thead><tr><th scope="col">Persona</th><th scope="col">Responde</th><th scope="col" class="num">Valor</th><th scope="col" class="num">Abonado</th><th scope="col" class="num">Falta</th><th scope="col"><span class="sr">Acciones</span></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6" class="empty">Agrega a la primera persona.</td></tr>'}</tbody>
    </table></div>`;
  }

  function viewAjustes() {
    const c = db.config;
    return `
    <h1 class="page-h">Ajustes</h1>
    <form class="form-grid" data-form="config">
      <fieldset><legend>Natillera</legend>
        ${field('nombre', 'Nombre', c.nombre)}
        ${field('cicloInicio', 'Primer mes del ciclo', c.cicloInicio, 'month')}
        ${field('meses', 'Meses del ciclo', c.meses, 'number', 'min="1" max="24"')}
        ${field('entrega', 'Fecha de entrega del ahorro', c.entrega, 'date')}
        ${field('cuotaMensual', 'Cuota mensual general (0 si es libre)', c.cuotaMensual, 'number', 'min="0" step="1000"')}
        <p class="fld-wide sec-note">Aplica a quien no tenga una cuota propia. La de cada socio se cambia en Socios → Cuotas e intereses.</p>
      </fieldset>
      <fieldset><legend>Préstamos</legend>
        ${field('tasaSocio', 'Interés mensual general para socios (%)', c.tasaSocio, 'number', 'min="0" step="0.1"')}
        ${field('tasaParticular', 'Interés mensual para particulares (%)', c.tasaParticular, 'number', 'min="0" step="0.1"')}
        ${field('plazoMax', 'Cuotas máximas', c.plazoMax, 'number', 'min="1" max="24"')}
        <label class="fld fld-wide"><span>Condiciones que ven los socios (una por línea)</span><textarea name="condiciones" rows="8">${esc(c.condiciones.join('\n'))}</textarea></label>
      </fieldset>
      ${mode === 'local' ? `<fieldset><legend>Clave de administración</legend>
        ${field('adminPin', 'Nueva clave', '', 'password', 'inputmode="numeric" minlength="4" placeholder="Déjala vacía para no cambiarla"')}
      </fieldset>` : ''}
      <div class="form-actions"><button class="btn btn-ink" type="submit">Guardar ajustes</button></div>
    </form>

    <section class="backup" aria-labelledby="bk-h">
      <h2 id="bk-h">Copias de seguridad</h2>
      <p>${mode === 'remote' ? 'Los datos están guardados en línea y se ven al instante en todos los teléfonos. Aun así, descarga una copia de seguridad cada mes y guárdala en tu correo o en Drive.' : 'Los datos se guardan solo en este dispositivo. Descarga una copia de seguridad cada vez que registres pagos.'}</p>
      <div class="row-actions">
        <button class="btn btn-ink" data-act="export">Descargar copia de seguridad</button>
        <label class="btn btn-line file-btn">Cargar una copia<input type="file" accept="application/json,.json" data-act="import"></label>
        <button class="btn btn-line" data-act="export-csv">Descargar planilla para Excel</button>
      </div>
    </section>

    <section class="backup" aria-labelledby="sh-h">
      <h2 id="sh-h">Invitar a los socios</h2>
      <p>Envía este enlace por el grupo de WhatsApp. Cada socio lo abre, elige su nombre y su teléfono lo recuerda. Desde el menú del navegador puede tocar “Agregar a la pantalla de inicio” para tenerla como una app.</p>
      <div class="uid-box"><code>${esc(location.href.split('#')[0].split('?')[0])}</code><button class="btn-mini" data-act="copy-link">Copiar enlace</button></div>
    </section>`;
  }

  function field(name, label, value, type = 'text', extra = '') {
    return `<label class="fld"><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
  }

  /* ---------- Íconos ---------- */
  function icon(n) {
    const p = { x: 'M6 6l12 12M18 6L6 18', back: 'M15 5l-7 7 7 7' }[n];
    return `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${p}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  /* ---------- Diálogos ---------- */
  function openDialog(title, body, formName, data = {}) {
    if (dlg.open) dlg.close();
    dlg.innerHTML = `<form method="dialog" class="dlg-form" data-form="${formName}" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}>
      <div class="dlg-head"><h2>${title}</h2><button type="button" class="icon-btn" data-act="close" aria-label="Cerrar">${icon('x')}</button></div>
      ${body}
    </form>`;
    dlg.showModal();
    const first = dlg.querySelector('input:not([type=hidden]):not([readonly]), select, textarea');
    first?.focus();
  }
  const closeDialog = () => dlg.open && dlg.close();

  const socioOptions = (sel, filterActive = true) => [...db.socios].filter(s => !filterActive || s.activo || s.id === sel).sort((a, b) => a.numero - b.numero)
    .map(s => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${s.numero}. ${esc(s.nombre)}</option>`).join('');

  function dlgAporte(socioId, periodo) {
    const ps = periods();
    const cur = currentPeriodKey();
    periodo = periodo || (ps.some(p => p.key === cur) ? cur : ps[0].key);
    const existentes = socioId ? db.aportes.filter(a => a.socioId === socioId && a.periodo === periodo) : [];
    const pLabel = ps.find(p => p.key === periodo)?.long;
    openDialog(socioId ? `${esc(socioName(socioId))}` : 'Registrar aporte', `
      ${existentes.length ? `<p class="dlg-note">Ya registrado en ${esc(pLabel)}:</p><ul class="ledger compact">${existentes.map(a => `<li class="ledger-row"><span class="ledger-date">${fDate(a.fecha)}</span><span class="ledger-amt">${money(a.valor)}</span><button type="button" class="icon-btn" data-act="del-aporte" data-id="${a.id}" aria-label="Borrar este aporte">${icon('x')}</button></li>`).join('')}</ul><p class="dlg-note">Agregar otro aporte:</p>` : ''}
      <div class="form-grid">
        ${socioId ? `<input type="hidden" name="socioId" value="${socioId}">` : `<label class="fld fld-wide"><span>Socio</span><select name="socioId" required><option value="">Elige un socio</option>${socioOptions()}</select></label>`}
        <label class="fld"><span>Mes al que abona</span><select name="periodo">${ps.map(p => `<option value="${p.key}" ${p.key === periodo ? 'selected' : ''}>${esc(p.long)}</option>`).join('')}</select></label>
        ${field('fecha', 'Fecha en que pagó', todayISO(), 'date', 'required')}
        ${field('valor', 'Valor', cuotaDe(socioId && socioById(socioId)) || '', 'number', 'min="1" step="1" required inputmode="numeric"')}
      </div>
      <div class="form-actions"><button type="button" class="btn btn-line" data-act="close">Cancelar</button><button class="btn btn-ink" type="submit">Guardar aporte</button></div>`, 'aporte');
  }

  function dlgSocio(id) {
    const s = id ? socioById(id) : { numero: Math.max(0, ...db.socios.map(x => x.numero)) + 1, nombre: '', telefono: '', pin: '', activo: true, intereses: 0 };
    openDialog(id ? 'Editar socio' : 'Agregar socio', `
      <div class="form-grid">
        ${field('nombre', 'Nombre completo', s.nombre, 'text', 'required')}
        ${field('numero', 'Número de socio', s.numero, 'number', 'min="1" required')}
        ${field('telefono', 'Celular', s.telefono, 'tel')}
        ${mode === 'local' ? field('pin', 'Clave para ver su ahorro', s.pin || String(s.numero).padStart(4, '0'), 'text', 'inputmode="numeric" minlength="4" required') : ''}
        ${field('cuota', `Cuota mensual (vacío: la general${db.config.cuotaMensual ? `, ${money(db.config.cuotaMensual)}` : ', libre'})`, s.cuota || '', 'number', 'min="0" step="1000" inputmode="numeric"')}
        ${field('tasa', `Interés mensual de sus préstamos, % (vacío: ${db.config.tasaSocio} %)`, tieneValor(s.tasa) ? s.tasa : '', 'number', 'min="0" step="0.1"')}
        ${field('intereses', 'Intereses que le corresponden al cierre', s.intereses || 0, 'number', 'min="0" step="1"')}
        <label class="chk"><input type="checkbox" name="activo" ${s.activo ? 'checked' : ''}> Sigue activo en la natillera</label>
      </div>
      <p class="form-error" role="alert"></p>
      <div class="form-actions">
        ${id ? `<button type="button" class="btn-link danger" data-act="del-socio" data-id="${id}">Borrar socio</button>` : ''}
        <button type="button" class="btn btn-line" data-act="close">Cancelar</button><button class="btn btn-ink" type="submit">Guardar</button>
      </div>`, 'socio', { id: id || '' });
  }

  function dlgCuotas() {
    const c = db.config;
    const socios = [...db.socios].sort((a, b) => a.numero - b.numero);
    openDialog('Cuotas e intereses', `
      <p class="dlg-note">Deja la casilla vacía para usar la general: cuota ${c.cuotaMensual ? money(c.cuotaMensual) : 'libre'} e interés del ${c.tasaSocio} %. El interés nuevo se usa en los préstamos que se creen desde ahora; los que ya existen se cambian desde cada préstamo.</p>
      <div class="table-wrap cuotas-wrap"><table class="cuotas-tbl">
        <thead><tr><th scope="col">Socio</th><th scope="col">Cuota mensual</th><th scope="col">Interés %</th></tr></thead>
        <tbody>${socios.map(s => `<tr class="${s.activo ? '' : 'inactive'}">
          <th scope="row"><span class="num-badge">${s.numero}</span>${esc(s.nombre)}</th>
          <td><input name="cuota-${s.id}" type="number" min="0" step="1000" inputmode="numeric" value="${s.cuota || ''}" placeholder="${c.cuotaMensual || 'Libre'}" aria-label="Cuota mensual de ${esc(s.nombre)}"></td>
          <td><input name="tasa-${s.id}" type="number" min="0" step="0.1" inputmode="decimal" value="${tieneValor(s.tasa) ? s.tasa : ''}" placeholder="${c.tasaSocio}" aria-label="Interés de ${esc(s.nombre)}"></td>
        </tr>`).join('')}</tbody>
      </table></div>
      <div class="form-actions"><button type="button" class="btn btn-line" data-act="close">Cancelar</button><button class="btn btn-ink" type="submit">Guardar cambios</button></div>`, 'cuotas');
  }

  function dlgPrestamo(id) {
    const c = db.config;
    const p = id ? db.prestamos.find(x => x.id === id) : { tipo: 'particular', prestatario: '', socioId: '', codeudorId: '', fecha: todayISO(), primeraCuota: addPeriod(todayISO(), 1, 'mensual'), valor: '', tasa: c.tasaParticular, nCuotas: 1, periodicidad: 'mensual', interesTotal: '', nota: '' };
    openDialog(id ? 'Editar préstamo' : 'Nuevo préstamo', `
      <div class="form-grid" data-loan-form>
        <fieldset class="fld-wide seg"><legend>¿A quién se presta?</legend>
          <label><input type="radio" name="tipo" value="socio" ${p.tipo === 'socio' ? 'checked' : ''}> A un socio (el interés de cada socio)</label>
          <label><input type="radio" name="tipo" value="particular" ${p.tipo === 'particular' ? 'checked' : ''}> A un particular (${c.tasaParticular} %)</label>
        </fieldset>
        <label class="fld" data-show="socio"><span>Socio que recibe el préstamo</span><select name="socioId"><option value="">Elige un socio</option>${socioOptions(p.socioId)}</select></label>
        <label class="fld" data-show="particular"><span>Nombre de quien recibe el préstamo</span><input name="prestatario" value="${esc(p.prestatario)}"></label>
        <label class="fld"><span>Codeudor (socio que responde)</span><select name="codeudorId"><option value="">Sin codeudor</option>${socioOptions(p.codeudorId)}</select></label>
        ${field('valor', 'Valor prestado', p.valor, 'number', 'min="1" step="1" required inputmode="numeric"')}
        ${field('fecha', 'Fecha del préstamo', p.fecha, 'date', 'required')}
        <label class="fld"><span>Periodicidad</span><select name="periodicidad"><option value="mensual" ${p.periodicidad === 'mensual' ? 'selected' : ''}>Mensual</option><option value="quincenal" ${p.periodicidad === 'quincenal' ? 'selected' : ''}>Quincenal</option></select></label>
        <label class="fld"><span>Número de cuotas</span><select name="nCuotas">${Array.from({ length: Math.max(c.plazoMax, p.nCuotas) }, (_, i) => `<option ${i + 1 === p.nCuotas ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></label>
        ${field('primeraCuota', 'Fecha de la primera cuota', p.primeraCuota, 'date', 'required')}
        ${field('tasa', 'Interés mensual (%)', p.tasa, 'number', 'min="0" step="0.1" required')}
        ${field('interesTotal', 'Interés total', p.interesTotal, 'number', 'min="0" step="1" required')}
        <p class="fld-wide calc-note" data-calc></p>
        <label class="fld fld-wide"><span>Nota (opcional)</span><input name="nota" value="${esc(p.nota)}"></label>
      </div>
      <p class="form-error" role="alert"></p>
      <div class="form-actions">
        ${id ? `<button type="button" class="btn-link danger" data-act="del-prestamo" data-id="${id}">Borrar préstamo</button>` : ''}
        <button type="button" class="btn btn-line" data-act="close">Cancelar</button><button class="btn btn-ink" type="submit">${id ? 'Guardar cambios' : 'Crear préstamo'}</button>
      </div>`, 'prestamo', { id: id || '' });
    const f = dlg.querySelector('form');
    f.dataset.interesManual = id ? '1' : '';
    syncLoanForm(f, null);
  }

  function syncLoanForm(f, changed) {
    const c = db.config;
    const tipo = f.tipo.value;
    f.querySelectorAll('[data-show]').forEach(el => { el.hidden = el.dataset.show !== tipo; });
    if (changed === 'tipo' || (changed === 'socioId' && tipo === 'socio')) f.tasa.value = tipo === 'socio' ? tasaDe(socioById(f.socioId.value)) : c.tasaParticular;
    if (changed === 'interesTotal') f.dataset.interesManual = '1';
    else if (changed && ['valor', 'tasa', 'nCuotas', 'periodicidad', 'tipo', 'socioId'].includes(changed)) f.dataset.interesManual = '';
    const valor = Number(f.valor.value) || 0, n = Number(f.nCuotas.value) || 1;
    if (!f.dataset.interesManual) f.interesTotal.value = valor ? interesSugerido(valor, Number(f.tasa.value) || 0, n, f.periodicidad.value) : '';
    if ((changed === 'fecha' || changed === 'periodicidad') && f.fecha.value) f.primeraCuota.value = f.periodicidad.value === 'quincenal' ? addPeriod(f.fecha.value, 1, 'quincenal') : addPeriod(f.fecha.value, 1, 'mensual');
    const total = valor + (Number(f.interesTotal.value) || 0);
    f.querySelector('[data-calc]').textContent = valor ? `Total a pagar ${money(total)} en ${plural(n, 'cuota', 'cuotas')} de unos ${money(Math.ceil(total / n / 100) * 100)}. El interés se calcula como ${f.tasa.value} % del valor prestado por cada mes de plazo; puedes cambiar el porcentaje o el interés total a mano.` : '';
  }

  function dlgPago(id) {
    const p = db.prestamos.find(x => x.id === id);
    const L = loan(p);
    const sug = L.proxima ? L.proxima.valor - L.proxima.cubierto : L.saldo;
    openDialog(`Pago de ${esc(prestatarioNombre(p))}`, `
      <p class="dlg-note">Saldo actual ${money(L.saldo)}.${L.proxima ? ` Cuota ${L.proxima.n} del ${fDate(L.proxima.fecha)}: ${money(sug)}.` : ''}</p>
      <div class="form-grid">
        ${field('fecha', 'Fecha del pago', todayISO(), 'date', 'required')}
        ${field('valor', 'Valor recibido', sug, 'number', `min="1" max="${L.saldo}" step="1" required inputmode="numeric"`)}
        ${field('nota', 'Nota (opcional)', '', 'text', 'placeholder="Ej. pagó por Nequi"')}
      </div>
      <div class="form-actions"><button type="button" class="btn btn-line" data-act="close">Cancelar</button><button class="btn btn-ink" type="submit">Guardar pago</button></div>`, 'pago', { id });
  }

  function dlgCaja() {
    const k = db.config.caja;
    openDialog('Efectivo y banco', `
      <p class="dlg-note">Escribe lo que hay hoy en efectivo y lo que muestra la cuenta.</p>
      <div class="form-grid">
        ${field('efectivo', 'Efectivo', k.efectivo, 'number', 'min="0" step="1" inputmode="numeric"')}
        ${field('bancoNombre', 'Nombre de la cuenta', k.bancoNombre)}
        ${field('banco', 'Saldo de la cuenta', k.banco, 'number', 'min="0" step="1" inputmode="numeric"')}
      </div>
      <div class="form-actions"><button type="button" class="btn btn-line" data-act="close">Cancelar</button><button class="btn btn-ink" type="submit">Guardar</button></div>`, 'caja');
  }

  function dlgActividad(id) {
    const a = id ? db.actividades.find(x => x.id === id) : { nombre: '', fecha: todayISO(), valorUnitario: '', costo: 0 };
    openDialog(id ? 'Editar actividad' : 'Nueva actividad', `
      <div class="form-grid">
        ${field('nombre', 'Nombre', a.nombre, 'text', 'required placeholder="Ej. Rifa de navidad"')}
        ${field('fecha', 'Fecha', a.fecha, 'date', 'required')}
        ${field('valorUnitario', 'Valor por persona o unidad', a.valorUnitario, 'number', 'min="0" step="1" required')}
        ${field('costo', 'Costos de la actividad', a.costo, 'number', 'min="0" step="1"')}
      </div>
      <div class="form-actions">
        ${id ? `<button type="button" class="btn-link danger" data-act="del-actividad" data-id="${id}">Borrar actividad</button>` : ''}
        <button type="button" class="btn btn-line" data-act="close">Cancelar</button><button class="btn btn-ink" type="submit">Guardar</button></div>`, 'actividad', { id: id || '' });
  }

  function dlgParticipante(actId, id) {
    const act = db.actividades.find(x => x.id === actId);
    const pa = id ? act.participantes.find(x => x.id === id) : { nombre: '', socioId: '', responsable: '', cantidad: 1, valor: null, abonos: [] };
    openDialog(id ? 'Editar persona' : 'Agregar persona', `
      <div class="form-grid">
        ${field('nombre', 'Nombre', pa.nombre, 'text', 'required')}
        <label class="fld"><span>Socio que responde</span><select name="socioId"><option value="">Ninguno</option>${socioOptions(pa.socioId)}</select></label>
        ${field('cantidad', 'Cantidad', pa.cantidad || 1, 'number', 'min="1" step="1"')}
        ${field('valor', `Valor distinto (vacío = ${money(act.valorUnitario)} por unidad)`, pa.valor ?? '', 'number', 'min="0" step="1"')}
        ${id ? '' : field('abono', 'Abono inicial (opcional)', '', 'number', 'min="0" step="1"')}
      </div>
      ${id && pa.abonos.length ? `<p class="dlg-note">Abonos:</p><ul class="ledger compact">${pa.abonos.map((ab, i) => `<li class="ledger-row"><span class="ledger-date">${fDate(ab.fecha)}</span><span class="ledger-amt">${money(ab.valor)}</span><button type="button" class="icon-btn" data-act="del-abono" data-act-id="${actId}" data-pa="${pa.id}" data-i="${i}" aria-label="Borrar abono de ${money(ab.valor)}">${icon('x')}</button></li>`).join('')}</ul>` : ''}
      <div class="form-actions">
        ${id ? `<button type="button" class="btn-link danger" data-act="del-participante" data-act-id="${actId}" data-id="${id}">Quitar persona</button>` : ''}
        <button type="button" class="btn btn-line" data-act="close">Cancelar</button><button class="btn btn-ink" type="submit">Guardar</button></div>`, 'participante', { actividad: actId, id: id || '' });
  }

  function dlgAbono(actId, id) {
    const act = db.actividades.find(x => x.id === actId);
    const pa = act.participantes.find(x => x.id === id);
    const falta = esperado(act, pa) - abonado(pa);
    openDialog(`Abono de ${esc(pa.nombre)}`, `
      <p class="dlg-note">Falta ${money(falta)} para ${esc(act.nombre)}.</p>
      <div class="form-grid">
        ${field('fecha', 'Fecha', todayISO(), 'date', 'required')}
        ${field('valor', 'Valor', falta, 'number', 'min="1" step="1" required')}
      </div>
      <div class="form-actions"><button type="button" class="btn btn-line" data-act="close">Cancelar</button><button class="btn btn-ink" type="submit">Guardar abono</button></div>`, 'abono', { actividad: actId, id });
  }

  function confirmDialog(text, okLabel, onOk) {
    openDialog('¿Seguro?', `<p class="dlg-note">${text}</p>
      <div class="form-actions"><button type="button" class="btn btn-line" data-act="close">Cancelar</button><button type="submit" class="btn btn-red">${okLabel}</button></div>`, 'confirm');
    pendingConfirm = onOk;
  }
  let pendingConfirm = null;

  /* ---------- Avisos ---------- */
  let toastT;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600);
  }

  /* ---------- Formularios ---------- */
  const forms = {
    login(f) {
      const s = socioById(f.socio.value);
      if (!s) { $('#login-error').textContent = 'Elige tu nombre en la lista.'; return; }
      if (mode === 'local' && String(s.pin || '') !== (f.pin?.value || '').trim()) { $('#login-error').textContent = 'La clave no coincide con ese nombre. Revisa los números o pídela a la administración.'; return; }
      session.set({ role: 'socio', socioId: s.id });
      firstMemberRender = true;
      route(); window.scrollTo(0, 0);
    },
    async 'login-admin'(f) {
      if (mode === 'remote') {
        const err = $('#login-error');
        const btn = f.querySelector('[type=submit]');
        btn.disabled = true; err.textContent = '';
        try {
          await backend.auth.signIn(f.email.value.trim(), f.pass.value);
          adminForm = false; viewAsMember = false; session.clear();
          current = 'resumen';
          document.activeElement?.blur(); route();
        } catch (e) {
          const c = e?.code || '';
          err.textContent = /invalid-credential|wrong-password|user-not-found|invalid-email/.test(c) ? 'El correo o la contraseña no coinciden.'
            : /too-many-requests/.test(c) ? 'Demasiados intentos. Espera unos minutos o usa “Olvidé la contraseña”.'
            : /network/.test(c) ? 'Sin conexión. Revisa el internet e inténtalo de nuevo.'
            : 'No se pudo entrar. Inténtalo de nuevo.';
          btn.disabled = false;
        }
        return;
      }
      if (f.pin.value.trim() !== String(db.config.adminPin)) { $('#login-error').textContent = 'Clave incorrecta.'; return; }
      session.set({ role: 'admin' });
      go('resumen');
    },
    aporte(f) {
      const valor = Number(f.valor.value);
      if (!f.socioId.value || !valor) return;
      put('aportes', { id: uid('a'), socioId: f.socioId.value, periodo: f.periodo.value, fecha: f.fecha.value, valor });
      closeDialog(); route();
      toast(`Aporte guardado: ${money(valor)} de ${firstName(socioName(f.socioId.value))}.`);
      app.querySelector(`[data-socio="${f.socioId.value}"][data-periodo="${f.periodo.value}"]`)?.classList.add('just-stamped');
    },
    socio(f) {
      const id = f.dataset.id;
      const numero = Number(f.numero.value);
      const err = f.querySelector('.form-error');
      if (db.socios.some(s => s.numero === numero && s.id !== id)) { err.textContent = `El número ${numero} ya lo tiene ${socioName(db.socios.find(s => s.numero === numero).id)}.`; return; }
      const data = { nombre: f.nombre.value.trim(), numero, telefono: f.telefono.value.trim(), intereses: Number(f.intereses.value) || 0, activo: f.activo.checked,
        cuota: Number(f.cuota.value) || 0, tasa: f.tasa.value.trim() === '' ? null : Number(f.tasa.value) };
      if (f.pin) data.pin = f.pin.value.trim();
      const base = id ? socioById(id) : { id: uid('s'), ...(mode === 'local' ? { pin: String(numero).padStart(4, '0') } : {}) };
      put('socios', { ...base, ...data });
      closeDialog(); route(); toast(id ? 'Socio guardado.' : `${data.nombre} quedó como socio ${numero}.`);
    },
    prestamo(f) {
      const tipo = f.tipo.value;
      const err = f.querySelector('.form-error');
      if (tipo === 'socio' && !f.socioId.value) { err.textContent = 'Elige el socio que recibe el préstamo.'; return; }
      if (tipo === 'particular' && !f.prestatario.value.trim()) { err.textContent = 'Escribe el nombre de quien recibe el préstamo.'; return; }
      if (tipo === 'particular' && !f.codeudorId.value) { err.textContent = 'Un préstamo a un particular necesita un socio que responda por él.'; return; }
      const data = {
        tipo, socioId: tipo === 'socio' ? f.socioId.value : null, prestatario: tipo === 'particular' ? f.prestatario.value.trim() : '',
        codeudorId: f.codeudorId.value || null, valor: Number(f.valor.value), fecha: f.fecha.value, periodicidad: f.periodicidad.value,
        nCuotas: Number(f.nCuotas.value), primeraCuota: f.primeraCuota.value, tasa: Number(f.tasa.value), interesTotal: Number(f.interesTotal.value) || 0, nota: f.nota.value.trim()
      };
      const id = f.dataset.id;
      const base = id ? db.prestamos.find(p => p.id === id) : { id: uid('p'), pagos: [] };
      put('prestamos', { ...base, ...data });
      closeDialog(); go('prestamo/' + base.id); toast(id ? 'Préstamo actualizado.' : 'Préstamo creado.');
    },
    pago(f) {
      const p = db.prestamos.find(x => x.id === f.dataset.id);
      const valor = Number(f.valor.value);
      const pagos = [...p.pagos, { id: uid('g'), fecha: f.fecha.value, valor, nota: f.nota.value.trim() }].sort((a, b) => a.fecha.localeCompare(b.fecha));
      const np = { ...p, pagos };
      put('prestamos', np);
      closeDialog(); route();
      toast(loan(np).saldo <= 0 ? 'Pago guardado. El préstamo quedó pagado.' : `Pago guardado: ${money(valor)}.`);
    },
    caja(f) {
      db.config = { ...db.config, caja: { efectivo: Number(f.efectivo.value) || 0, banco: Number(f.banco.value) || 0, bancoNombre: f.bancoNombre.value.trim() || 'Banco' } };
      putConfig(); closeDialog(); route(); toast('Caja actualizada.');
    },
    actividad(f) {
      const data = { nombre: f.nombre.value.trim(), fecha: f.fecha.value, valorUnitario: Number(f.valorUnitario.value) || 0, costo: Number(f.costo.value) || 0 };
      const id = f.dataset.id;
      const base = id ? db.actividades.find(a => a.id === id) : { id: uid('act'), participantes: [] };
      put('actividades', { ...base, ...data });
      closeDialog(); go('actividad/' + base.id); toast('Actividad guardada.');
    },
    participante(f) {
      const act = db.actividades.find(a => a.id === f.dataset.actividad);
      const data = { nombre: f.nombre.value.trim(), socioId: f.socioId.value || null, cantidad: Number(f.cantidad.value) || 1, valor: f.valor.value === '' ? null : Number(f.valor.value) };
      const id = f.dataset.id;
      const participantes = id
        ? act.participantes.map(p => p.id === id ? { ...p, ...data } : p)
        : [...act.participantes, { id: uid('pa'), responsable: '', abonos: Number(f.abono.value) ? [{ valor: Number(f.abono.value), fecha: todayISO() }] : [], ...data }];
      put('actividades', { ...act, participantes });
      closeDialog(); route(); toast('Guardado.');
    },
    abono(f) {
      const act = db.actividades.find(a => a.id === f.dataset.actividad);
      const participantes = act.participantes.map(p => p.id === f.dataset.id ? { ...p, abonos: [...p.abonos, { valor: Number(f.valor.value), fecha: f.fecha.value }] } : p);
      put('actividades', { ...act, participantes });
      closeDialog(); route(); toast('Abono guardado.');
    },
    config(f) {
      const c = { ...db.config,
        nombre: f.nombre.value.trim() || 'Natillera', cicloInicio: f.cicloInicio.value, meses: Number(f.meses.value) || 12, entrega: f.entrega.value,
        cuotaMensual: Number(f.cuotaMensual.value) || 0, tasaSocio: Number(f.tasaSocio.value), tasaParticular: Number(f.tasaParticular.value),
        plazoMax: Number(f.plazoMax.value) || 6, condiciones: f.condiciones.value.split('\n').map(x => x.trim()).filter(Boolean)
      };
      if (f.adminPin?.value.trim()) c.adminPin = f.adminPin.value.trim();
      db.config = c; putConfig();
      document.activeElement?.blur(); route(); toast('Ajustes guardados.');
    },
    cuotas(f) {
      let n = 0;
      db.socios.forEach(s => {
        const cv = f.elements[`cuota-${s.id}`]?.value.trim() ?? '';
        const tv = f.elements[`tasa-${s.id}`]?.value.trim() ?? '';
        const cuota = Number(cv) || 0, tasa = tv === '' ? null : Number(tv);
        if (cuota !== (Number(s.cuota) || 0) || tasa !== (tieneValor(s.tasa) ? Number(s.tasa) : null)) { put('socios', { ...s, cuota, tasa }); n++; }
      });
      closeDialog(); route(); toast(n ? `Guardado: ${plural(n, 'socio actualizado', 'socios actualizados')}.` : 'No había cambios.');
    },
    confirm() { const fn = pendingConfirm; pendingConfirm = null; closeDialog(); fn?.(); }
  };

  document.addEventListener('submit', e => {
    const f = e.target.closest('[data-form]');
    if (!f) return;
    e.preventDefault();
    forms[f.dataset.form]?.(f);
  });

  document.addEventListener('input', e => {
    const f = e.target.closest('form');
    if (f && f.querySelector('[data-loan-form]')) syncLoanForm(f, e.target.name);
    if (f && f.dataset.form === 'aporte' && e.target.name === 'socioId' && f.valor) f.valor.value = cuotaDe(socioById(e.target.value)) || '';
  });

  /* ---------- Acciones ---------- */
  const actions = {
    'login-admin'() { adminForm = true; route(); app.querySelector('.login-form input')?.focus(); },
    'login-socio'() { adminForm = false; route(); },
    logout() { session.clear(); route(); },
    'view-member'() { viewAsMember = true; session.clear(); route(); },
    'back-admin'() { viewAsMember = false; session.clear(); go('resumen'); },
    async signout() { await backend?.auth.signOut().catch(() => {}); viewAsMember = false; session.clear(); adminForm = false; route(); },
    reload() { location.reload(); },
    async 'reset-pass'() {
      const email = app.querySelector('#email')?.value.trim();
      const err = $('#login-error');
      if (!email) { err.textContent = 'Escribe tu correo y vuelve a tocar “Olvidé la contraseña”.'; return; }
      try { await backend.auth.reset(email); toast('Te enviamos un correo para cambiar la contraseña.'); }
      catch { err.textContent = 'No se pudo enviar el correo. Revisa que esté bien escrito.'; }
    },
    async 'copy-uid'() { await copy(authUser?.uid || '', 'Código copiado.'); },
    async 'copy-link'() { await copy(location.href.split('#')[0].split('?')[0], 'Enlace copiado. Pégalo en el grupo de WhatsApp.'); },
    close() { closeDialog(); },
    'aporte-cell'(el) { dlgAporte(el.dataset.socio, el.dataset.periodo); },
    'new-aporte'(el) { dlgAporte(el.dataset.socio); },
    'del-aporte'(el) {
      const a = db.aportes.find(x => x.id === el.dataset.id);
      confirmDialog(`Se borrará el aporte de ${money(a.valor)} de ${esc(socioName(a.socioId))} del ${fDate(a.fecha)}.`, 'Borrar aporte', () => {
        del('aportes', a.id); route(); toast('Aporte borrado.');
      });
    },
    'edit-socio'(el) { dlgSocio(el.dataset.id); },
    cuotas() { dlgCuotas(); },
    'del-socio'(el) {
      const id = el.dataset.id;
      const s = socioById(id);
      const ligados = db.prestamos.filter(p => (p.socioId === id || p.codeudorId === id) && loan(p).saldo > 0);
      if (ligados.length) {
        confirmDialog(`${esc(s.nombre)} tiene ${plural(ligados.length, 'préstamo pendiente', 'préstamos pendientes')} como deudor o codeudor. Para no perder ese registro, márcalo como retirado: deja de aparecer en la lista de ingreso y conserva su historia.`, 'Marcar como retirado', () => {
          put('socios', { ...s, activo: false }); route(); toast(`${s.nombre} quedó como retirado.`);
        });
        return;
      }
      const suyos = db.aportes.filter(a => a.socioId === id);
      confirmDialog(`Se borrará a ${esc(s.nombre)}${suyos.length ? ` junto con sus ${plural(suyos.length, 'aporte', 'aportes')} (${money(sum(suyos, a => a.valor))})` : ''}. No se puede deshacer. Si solo se retiró, es mejor desmarcar “Sigue activo”.`, 'Borrar socio', () => {
        suyos.forEach(a => del('aportes', a.id));
        del('socios', id); go('socios'); toast(`${s.nombre} fue borrado.`);
      });
    },
    'edit-prestamo'(el) { dlgPrestamo(el.dataset.id); },
    'del-prestamo'(el) {
      confirmDialog('Se borrará el préstamo con todos sus pagos.', 'Borrar préstamo', () => {
        del('prestamos', el.dataset.id); go('prestamos'); toast('Préstamo borrado.');
      });
    },
    'new-pago'(el) { dlgPago(el.dataset.id); },
    'del-pago'(el) {
      const p = db.prestamos.find(x => x.id === el.dataset.loan);
      confirmDialog('Se borrará este pago del préstamo.', 'Borrar pago', () => {
        put('prestamos', { ...p, pagos: p.pagos.filter(x => x.id !== el.dataset.id) }); route(); toast('Pago borrado.');
      });
    },
    'edit-caja'() { dlgCaja(); },
    'edit-actividad'(el) { dlgActividad(el.dataset.id); },
    'del-actividad'(el) {
      confirmDialog('Se borrará la actividad y todos sus registros.', 'Borrar actividad', () => {
        del('actividades', el.dataset.id); go('actividades'); toast('Actividad borrada.');
      });
    },
    'edit-participante'(el) { dlgParticipante(el.dataset.actId, el.dataset.id); },
    'del-participante'(el) {
      const act = db.actividades.find(a => a.id === el.dataset.actId);
      confirmDialog('Se quitará a esta persona y sus abonos.', 'Quitar', () => {
        put('actividades', { ...act, participantes: act.participantes.filter(p => p.id !== el.dataset.id) }); route(); toast('Persona quitada.');
      });
    },
    'new-abono'(el) { dlgAbono(el.dataset.actId, el.dataset.id); },
    'del-abono'(el) {
      const act = db.actividades.find(a => a.id === el.dataset.actId);
      const i = Number(el.dataset.i);
      const participantes = act.participantes.map(p => p.id === el.dataset.pa ? { ...p, abonos: p.abonos.filter((_, j) => j !== i) } : p);
      put('actividades', { ...act, participantes }); closeDialog(); route(); toast('Abono borrado.');
    },
    export() {
      const { adminPin, ...config } = db.config;
      const data = { ...db, config: mode === 'remote' ? config : db.config, exportada: new Date().toISOString() };
      download(`natillera-copia-${todayISO()}.json`, JSON.stringify(data, null, 1), 'application/json');
      toast('Copia descargada. Guárdala en tu correo o en Drive.');
    },
    'export-csv'() {
      const ps = periods();
      const head = ['Número', 'Socio', 'Cuota mensual', 'Interés %', ...ps.map(p => p.long), 'Total'];
      const lines = [...db.socios].sort((a, b) => a.numero - b.numero).map(s => [s.numero, s.nombre, cuotaDe(s), tasaDe(s),
        ...ps.map(p => sum(db.aportes.filter(a => a.socioId === s.id && a.periodo === p.key), a => a.valor)), totalSocio(s.id)]);
      const csv = [head, ...lines].map(r => r.map(v => /[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(';')).join('\r\n');
      download(`natillera-planilla-${todayISO()}.csv`, '\ufeff' + csv, 'text/csv');
      toast('Planilla descargada. Ábrela con Excel.');
    }
  };

  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function copy(text, okMsg) {
    try { await navigator.clipboard.writeText(text); toast(okMsg); }
    catch { toast('El navegador no dejó copiar. Inténtalo de nuevo desde el botón.'); }
  }

  document.addEventListener('click', e => {
    const go_ = e.target.closest('[data-go]');
    if (go_) { e.preventDefault(); go(go_.dataset.go); return; }
    const el = e.target.closest('[data-act]');
    if (!el || el.tagName === 'INPUT') return;
    const fn = actions[el.dataset.act];
    if (fn) { e.preventDefault(); fn(el); }
  });

  document.addEventListener('focusout', () => { setTimeout(() => { if (renderPending) route(); }, 0); });

  document.addEventListener('change', e => {
    if (e.target.dataset.act !== 'import') return;
    const file = e.target.files[0];
    if (!file) return;
    file.text().then(txt => {
      const data = JSON.parse(txt);
      if (!data.config || !Array.isArray(data.socios) || !Array.isArray(data.aportes)) throw new Error('formato');
      confirmDialog(`La copia tiene ${data.socios.length} socios y ${data.aportes.length} aportes. Se agregará o reemplazará cada registro con el mismo código; lo demás se conserva.`, 'Cargar copia', () => {
        const { adminPin, exportada, ...cfg } = data.config;
        db.config = { ...db.config, ...cfg, ...(mode === 'local' && adminPin ? { adminPin } : {}) };
        if (remote?.batchSet) {
          const items = COLLS.flatMap(c => (data[c] || []).map(x => {
            const { pin, ...rest } = x;
            return [`${c}/${x.id}`, clean(c === 'socios' ? rest : x)];
          }));
          for (const c of COLLS) (data[c] || []).forEach(x => { const i = db[c].findIndex(y => y.id === x.id); if (i >= 0) db[c][i] = x; else db[c].push(x); });
          { const { adminPin: _pin, ...cfgOut } = db.config; items.push(['config/main', clean(cfgOut)]); }
          toast('Cargando la copia…');
          remote.batchSet(items).then(() => toast(`Copia cargada: ${items.length} registros.`)).catch(writeFail);
          route();
          return;
        }
        for (const c of COLLS) (data[c] || []).forEach(x => put(c, x));
        putConfig(); route(); toast('Copia cargada.');
      });
    }).catch(() => toast('Ese archivo no es una copia de la natillera.'));
    e.target.value = '';
  });

  dlg.addEventListener('click', e => { if (e.target === dlg) closeDialog(); });

  /* ---------- Arranque ---------- */
  function startLocal() {
    mode = 'local';
    db = loadLocal();
    saveLocal();
    window.addEventListener('storage', e => { if (e.key === KEY) { db = loadLocal(); route(); } });
    route();
  }

  async function startRemote(be) {
    backend = be;
    remote = be.db;
    const loaded = new Set();
    let authKnown = false;
    const tryReady = () => {
      if (mode === 'loading' && authKnown && loaded.size === COLLS.length + 1) { clearTimeout(timer); mode = 'remote'; }
      if (mode !== 'loading') route();
    };
    const timer = setTimeout(() => { if (mode === 'loading') { mode = 'remote'; route(); toast('La conexión está lenta; los datos pueden tardar en aparecer.'); } }, 9000);
    const onErr = e => { console.error(e); clearTimeout(timer); if (mode === 'loading') mode = 'remote'; route(); toast('No se pudieron leer los datos. Revisa la conexión y recarga.'); };

    be.auth.onChange(u => {
      authUser = u; isAdmin = !!u?.admin; authKnown = true;
      if (!u) viewAsMember = false;
      tryReady();
    });
    for (const c of COLLS) {
      remote.collection(c).onSnapshot(snap => {
        db[c] = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        if (!snap.metadata?.fromCache || snap.docs.length) loaded.add(c);
        tryReady();
      }, onErr);
    }
    remote.doc('config/main').onSnapshot(snap => {
      if (snap.exists) { const { adminPin, ...c } = snap.data(); db.config = { ...clone(DEFAULT_CONFIG), ...c }; }
      if (!snap.metadata?.fromCache || snap.exists) loaded.add('config');
      tryReady();
    }, onErr);
  }

  // Sin Firebase configurado: si seed.js está al lado (copia de trabajo), se usa en este navegador; si no, se explica cómo conectar.
  function startWithoutFirebase() {
    if (window.NATILLERA_SEED || safeLS.get(KEY)) return startLocal();
    const sc = document.createElement('script');
    sc.src = DEMO ? 'demo.js' : 'seed.js';
    sc.onload = startLocal;
    sc.onerror = () => { mode = 'setup'; route(); };
    document.head.append(sc);
  }

  const setOnline = v => { offline = !v; if (mode === 'remote') route(); };
  window.addEventListener('online', () => setOnline(true));
  window.addEventListener('offline', () => setOnline(false));

  route();
  const cfg = window.NATILLERA_FIREBASE;
  if (cfg?.apiKey && cfg?.projectId && !DEMO) {
    import('./firebase.js').then(m => m.connect(cfg)).then(startRemote).catch(e => { console.error(e); mode = 'error'; route(); });
  } else {
    startWithoutFirebase();
  }
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
}
