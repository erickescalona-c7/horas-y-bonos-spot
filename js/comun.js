// Utilidades compartidas: RUT, fechas, períodos 21→20 y conceptos.
(function () {
  'use strict';

  const CONCEPTOS = [
    { k: 'faena',          nombre: 'Faena / código',     corto: 'Faena', tipo: 'texto' },
    { k: 'h_trab',         nombre: 'Horas trabajadas',   corto: 'H. trab.', tipo: 'horas', max: 24 },
    { k: 'h_extra',        nombre: 'Horas extra',        corto: 'H. extra', tipo: 'horas', max: 24 },
    { k: 'h_emerg',        nombre: 'Horas turno emergencia', corto: 'H. emerg.', tipo: 'horas', max: 24 },
    { k: 'h_conduc',       nombre: 'Horas de conducción', corto: 'H. conduc.', tipo: 'horas', max: 24 },
    { k: 'turno_noche',    nombre: 'Turno noche',        corto: 'T. noche', tipo: 'bono', max: 1 },
    { k: 'altura',         nombre: 'Bono altura',        corto: 'Altura', tipo: 'bono', max: 1 },
    { k: 'disponibilidad', nombre: 'Bono disponibilidad', corto: 'Disponib.', tipo: 'bono', max: 3 },
    { k: 'emergencia',     nombre: 'Bono emergencia',    corto: 'Emerg.', tipo: 'bono', max: 5 },
    { k: 'festivo',        nombre: 'Bono festivo',       corto: 'Festivo', tipo: 'bono', max: 1 }
  ];
  const NUMERICOS = CONCEPTOS.filter(c => c.tipo !== 'texto');

  // Códigos de la hoja CODIGOS del Daily Pago (lista corta para el selector).
  const CODIGOS_FAENA = ['MLP', 'P-MLP', 'MLC', 'CNN', 'CCMC', 'CCMC SIN DAILY', 'CMP', 'CASS', 'STN', 'PPT', 'ROM', 'ALL',
    'TECK', 'PELLET', 'GUAC', 'MAG', 'ODS', 'PG', 'TALLER', 'TALLER COQ', 'OFIC', 'OFICINA COQ.', 'VENTAS', 'DTE', 'PPP', 'ACTIVIDAD', 'APOYO',
    'TRAS', 'CURSO', 'INDUCCION', 'EXAMEN', 'T.E', 'D', 'DD', 'P', 'PERM SIND', 'PERM S/G', 'LIC', 'VAC', 'FALLA'];
  // Códigos que significan "no trabajó" (descanso, licencia, vacaciones, permisos).
  const CODIGOS_NO_TRABAJO = ['D', 'DD', 'LIC', 'VAC', 'P', 'PERM SIND', 'PERM S/G', 'FALLA'];

  function normalizarRut(txt) {
    const x = String(txt || '').toUpperCase().replace(/[^0-9K]/g, '');
    if (x.length < 2) return '';
    return x.slice(0, -1).replace(/^0+/, '') + '-' + x.slice(-1);
  }
  function rutValido(rut) {
    if (!/^\d{1,9}-[\dK]$/.test(rut)) return false;
    const [cuerpo, dv] = rut.split('-');
    let suma = 0, mult = 2;
    for (let i = cuerpo.length - 1; i >= 0; i--) {
      suma += Number(cuerpo[i]) * mult;
      mult = mult === 7 ? 2 : mult + 1;
    }
    const r = 11 - (suma % 11);
    const esperado = r === 11 ? '0' : r === 10 ? 'K' : String(r);
    return esperado === dv;
  }
  function formatearRut(rut) {
    const n = normalizarRut(rut);
    if (!n) return '';
    const [c, dv] = n.split('-');
    return c.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '-' + dv;
  }

  // Clave inicial: los 6 primeros números del RUT (igual que privado.pin_inicial en el SQL).
  const pinInicial = rut => rut.split('-')[0].padEnd(6, '0').slice(0, 6);

  // Clave de administrador fácil de adivinar (igual que privado.clave_admin_debil en el SQL).
  function claveAdminDebil(p, usuario) {
    const u = String(usuario || '').replace(/[^0-9]/g, '');
    return /^([0-9]{1,5})\1+$/.test(p) || '0123456789'.repeat(4).concat('0').includes(p) || '9876543210'.repeat(4).concat('9').includes(p) ||
      (u.length >= 6 && p.includes(u));
  }

  function normalizarFaena(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return v === 0 ? '' : String(v);
    return String(v).toUpperCase().trim().replace(/\s+/g, ' ').replace(/^T,E$/, 'T.E');
  }

  // Fechas como texto ISO 'AAAA-MM-DD' (sin zonas horarias).
  const pad = n => String(n).padStart(2, '0');
  const iso = (a, m, d) => `${a}-${pad(m)}-${pad(d)}`;
  function partes(s) { const [a, m, d] = s.split('-').map(Number); return { a, m, d }; }
  function sumarDias(s, n) {
    const { a, m, d } = partes(s);
    const f = new Date(Date.UTC(a, m - 1, d + n));
    return iso(f.getUTCFullYear(), f.getUTCMonth() + 1, f.getUTCDate());
  }
  function hoyChile() {
    try {
      const t = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      return t; // en-CA da AAAA-MM-DD
    } catch (e) {
      const f = new Date(); return iso(f.getFullYear(), f.getMonth() + 1, f.getDate());
    }
  }
  // Período de pago: del 21 de un mes al 20 del siguiente.
  function periodoDe(s) {
    const { a, m, d } = partes(s);
    let ai = a, mi = m;
    if (d < 21) { mi = m - 1; if (mi === 0) { mi = 12; ai = a - 1; } }
    let af = ai, mf = mi + 1; if (mf === 13) { mf = 1; af = ai + 1; }
    return { desde: iso(ai, mi, 21), hasta: iso(af, mf, 20) };
  }
  function periodoVecino(p, delta) {
    return periodoDe(sumarDias(delta < 0 ? p.desde : p.hasta, delta < 0 ? -1 : 1));
  }
  // El período de hoy y los anteriores, del más nuevo al más antiguo.
  function ultimosPeriodos(hoy, cuantos) {
    const out = [periodoDe(hoy)];
    while (out.length < cuantos) out.push(periodoVecino(out[out.length - 1], -1));
    return out;
  }
  function diasEntre(desde, hasta) {
    const out = []; let s = desde;
    while (s <= hasta && out.length < 400) { out.push(s); s = sumarDias(s, 1); }
    return out;
  }
  const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  function diaSemana(s) { const { a, m, d } = partes(s); return DIAS[new Date(Date.UTC(a, m - 1, d)).getUTCDay()]; }
  function fechaCorta(s) { const { m, d } = partes(s); return `${pad(d)}-${pad(m)}`; }
  function fechaLarga(s) { const { a, m, d } = partes(s); return `${diaSemana(s)} ${d} de ${MESES[m - 1]} de ${a}`; }
  function nombrePeriodo(p) {
    const a = partes(p.desde), b = partes(p.hasta);
    return `21 ${MESES[a.m - 1].slice(0, 3)} – 20 ${MESES[b.m - 1].slice(0, 3)} ${b.a}`;
  }
  function fechaHora(ts) {
    if (!ts) return '—';
    const f = new Date(ts);
    if (isNaN(f)) return String(ts);
    return f.toLocaleString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function num(v) {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    const n = Number(String(v).replace(',', '.').trim());
    return isFinite(n) ? n : 0;
  }
  function fmtNum(n) {
    if (!n) return '0';
    return (Math.round(n * 10) / 10).toLocaleString('es-CL');
  }

  // Crea elementos sin innerHTML (todo valor externo va como texto).
  function el(tag, attrs, ...hijos) {
    const e = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat()) {
      if (h === null || h === undefined || h === false) continue;
      e.appendChild(typeof h === 'string' || typeof h === 'number' ? document.createTextNode(String(h)) : h);
    }
    return e;
  }
  function limpiar(nodo) { while (nodo.firstChild) nodo.removeChild(nodo.firstChild); return nodo; }

  function aviso(texto, tipo) {
    let caja = document.getElementById('avisos');
    if (!caja) { caja = el('div', { id: 'avisos', 'aria-live': 'polite', class: 'no-imprimir' }); document.body.appendChild(caja); }
    const a = el('div', { class: 'aviso ' + (tipo || 'ok'), text: texto });
    caja.appendChild(a);
    const dura = tipo === 'error' ? 7000 : 3800;
    setTimeout(() => a.classList.add('sale'), dura);
    setTimeout(() => a.remove(), dura + 500);
  }

  // Ventana modal (velo). Devuelve { velo, cerrar }. cerrar(true) cierra sin preguntar.
  //   opciones.puedeCerrar(): si devuelve false, no se cierra con Escape ni tocando fuera.
  function abrirVelo(contenido, opciones) {
    const o = opciones || {};
    const velo = el('div', { class: 'velo', role: 'dialog', 'aria-modal': 'true', 'aria-label': o.titulo || 'Ventana' }, contenido);
    const previo = document.activeElement;
    let cerrado = false;
    function cerrar(forzar) {
      if (cerrado) return true;
      if (!forzar && o.puedeCerrar && !o.puedeCerrar()) return false;
      cerrado = true;
      document.removeEventListener('keydown', tecla);
      velo.remove();
      if (!document.querySelector('.velo')) { document.body.classList.remove('con-velo'); fondoInerte(false); }
      if (previo && previo.focus && document.contains(previo)) { try { previo.focus(); } catch (e) { /* nada */ } }
      if (o.alCerrar) o.alCerrar();
      return true;
    }
    function tecla(ev) {
      if (ev.key !== 'Escape') return;
      const velos = document.querySelectorAll('.velo');
      if (velos[velos.length - 1] === velo) cerrar(false);
    }
    // Solo cierra si el toque empezó y terminó en el fondo (no al arrastrar desde un campo).
    let abajoEnFondo = false;
    velo.addEventListener('pointerdown', ev => { abajoEnFondo = ev.target === velo; });
    velo.addEventListener('click', ev => { if (ev.target === velo && abajoEnFondo && o.cierreFuera !== false) cerrar(false); });
    document.addEventListener('keydown', tecla);
    velo._cerrar = cerrar;
    document.body.classList.add('con-velo');
    fondoInerte(true);
    document.body.appendChild(velo);
    return { velo, cerrar };
  }
  // Con una ventana abierta, lo de atrás (barra, lista) no recibe foco ni toques:
  // así con el teclado no se llega a «Salir» por detrás y se pierde lo escrito.
  function fondoInerte(si) {
    if (si) {
      Array.from(document.body.children).forEach(n => {
        if (n.classList.contains('velo') || n.id === 'avisos' || n.hasAttribute('inert')) return;
        n.setAttribute('inert', ''); n.setAttribute('data-hb-inerte', '');
      });
    } else {
      document.querySelectorAll('[data-hb-inerte]').forEach(n => { n.removeAttribute('inert'); n.removeAttribute('data-hb-inerte'); });
    }
  }
  function cerrarVelos() {
    document.querySelectorAll('.velo').forEach(v => { if (v._cerrar) v._cerrar(true); else v.remove(); });
    document.body.classList.remove('con-velo'); fondoInerte(false);
  }
  // Mensaje fijo cuando la página no puede funcionar (config mala, etc.).
  function pantallaError(app, titulo, detalle) {
    limpiar(app).appendChild(el('div', { class: 'tarjeta login' },
      el('h1', { text: titulo }), el('div', { class: 'error', text: detalle }),
      el('div', { class: 'fila-btn' }, el('button', { class: 'btn ancho', type: 'button', text: 'Volver a cargar', onclick: () => location.reload() }))));
  }
  const soloDigitos = s => String(s === null || s === undefined ? '' : s).replace(/[^0-9kK]/g, '').toUpperCase();

  window.HB = {
    abrirVelo, cerrarVelos, pantallaError, soloDigitos,
    CONCEPTOS, NUMERICOS, CODIGOS_FAENA, CODIGOS_NO_TRABAJO,
    normalizarRut, rutValido, formatearRut, pinInicial, claveAdminDebil, normalizarFaena,
    iso, sumarDias, hoyChile, periodoDe, periodoVecino, ultimosPeriodos, diasEntre, diaSemana,
    fechaCorta, fechaLarga, nombrePeriodo, fechaHora, num, fmtNum, el, limpiar, aviso
  };
})();
