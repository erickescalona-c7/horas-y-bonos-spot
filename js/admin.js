// Panel del administrador: cuentas de trabajadores, cierre de período y
// comparación de lo anotado contra el Daily Pago (el Daily siempre manda).
(function () {
  'use strict';
  const { el, limpiar, aviso } = HB;
  const app = document.getElementById('app');
  const barraDer = document.getElementById('barra-der');
  const LLAVE_TOKEN = 'hb_token_admin';
  const CFG = window.HB_CONFIG || {};
  const XLSX_LOCAL = 'js/vendor/xlsx.full.min.js';
  const XLSX_CDN = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
  // Huella del archivo oficial (calculada el 14-12-2026): si el sitio entregara otra cosa, el navegador no lo ejecuta.
  const XLSX_CDN_HUELLA = 'sha384-EnyY0/GSHQGSxSgMwaIPzSESbqoOLSexfnSMN2AP+39Ckmn92stwABZynq1JyzdT';
  // Cuentas de una tanda cuya respuesta se perdió: pueden haber quedado creadas sin salir en la hoja de claves.
  const dudosos = new Set();

  if (HB_API.modo === 'error') { HB.pantallaError(app, 'El panel no está configurado', HB_API.motivo); return; }

  const E = {
    token: sessionStorage.getItem(LLAVE_TOKEN), info: null, pestana: 'registros',
    archivo: null, buffer: null, daily: null, pideInicio: null, trabajadores: [], trabVer: 0, comp: null, auditoria: null,
    filtro: { texto: '', estado: '', vista: 'resumen', tipo: '', concepto: '' },
    rango: { desde: '', hasta: '' },
    reg: { periodo: null, filas: null, seq: 0, texto: '', vista: 'personas', nota: '' }
  };

  async function api(fn, args) {
    const tok = E.token;
    try { return await HB_API.llamar(fn, Object.assign({ p_token: tok }, args || {})); }
    catch (e) {
      if (E.token !== tok) throw e; // respuesta atrasada de una sesión que ya no es la actual
      if (e.codigo === 'HB_SESION') salir(true);
      else if (e.codigo === 'HB_CAMBIAR') cambioObligatorio();
      throw e;
    }
  }
  const sigueDentro = e => !!E.token && e.codigo !== 'HB_SESION' && e.codigo !== 'HB_CAMBIAR';
  function salir(vencida, mensaje) {
    if (E.token && !vencida) HB_API.llamar('hb_salir', { p_token: E.token }).catch(() => {});
    sessionStorage.removeItem(LLAVE_TOKEN); E.token = null; E.info = null;
    E.reg.periodo = null; E.reg.filas = null; E.reg.nota = ''; E.reg.seq++;
    // Una hoja de claves abierta NO se cierra sola: puede estar por imprimirse.
    document.querySelectorAll('.velo').forEach(v => { if (!v.querySelector('.claves') && v._cerrar) v._cerrar(true); });
    login(mensaje || (vencida ? 'Tu sesión venció. Vuelve a entrar.' : ''));
  }
  function barra() {
    limpiar(barraDer);
    if (HB_API.modo === 'demo') barraDer.appendChild(el('span', { class: 'etq-demo', text: 'DEMO' }));
    if (E.token) barraDer.appendChild(el('button', { class: 'btn claro chico', type: 'button', text: 'Salir', onclick: () => salir(false) }));
  }
  const errorCaja = () => el('div', { class: 'error oculto', role: 'alert' });
  const mostrarError = (caja, msg) => { caja.textContent = msg; caja.classList.remove('oculto'); };
  function kpi(v, t, cls) { return el('div', { class: 'kpi ' + (cls || '') }, el('b', { text: v }), el('span', { text: t })); }

  // Ejecuta una acción de un botón: lo bloquea mientras corre (sin doble clic) y
  // muestra cualquier error en la caja indicada (o como aviso).
  async function conBoton(boton, caja, fn) {
    if (boton.disabled) return;
    const texto = boton.textContent;
    boton.disabled = true; if (caja) caja.classList.add('oculto');
    try { await fn(); }
    catch (e) {
      if (e.codigo !== 'HB_SESION' && e.codigo !== 'HB_CAMBIAR') { if (caja && document.contains(caja)) mostrarError(caja, e.message); else aviso(e.message, 'error'); }
    } finally { boton.disabled = false; boton.textContent = texto; }
  }
  async function refrescarTrabajadores() {
    try { const t = await api('hb_admin_trabajadores'); if (Array.isArray(t)) { E.trabajadores = t; E.trabVer++; } return true; }
    catch (e) { if (sigueDentro(e)) aviso('No se pudo actualizar la lista de trabajadores: ' + e.message, 'error'); return false; }
  }

  // ---------------- Lector de Excel (SheetJS) ----------------
  // Primero la copia local (js/vendor); si no está, la del sitio oficial de SheetJS.
  let promesaXlsx = null;
  function cargarXlsx() {
    if (typeof XLSX !== 'undefined') return Promise.resolve(true);
    if (promesaXlsx) return promesaXlsx;
    const traer = (src, huella) => new Promise(ok => {
      const s = el('script', { src });
      if (huella) { s.integrity = huella; s.crossOrigin = 'anonymous'; }
      s.onload = () => ok(typeof XLSX !== 'undefined'); s.onerror = () => { s.remove(); ok(false); };
      document.head.appendChild(s);
    });
    promesaXlsx = traer(XLSX_LOCAL).then(si => si || traer(XLSX_CDN, XLSX_CDN_HUELLA)).then(si => { if (!si) promesaXlsx = null; return si; });
    return promesaXlsx;
  }

  // ---------------- Login ----------------
  function login(msg) {
    barra();
    const u = el('input', { type: 'text', id: 'adm_u', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', value: HB_API.modo === 'demo' ? HB_API.ADMIN_DEMO.usuario : '' });
    const c = el('input', { type: 'password', id: 'adm_c', autocomplete: 'current-password', inputmode: 'numeric' });
    // Las claves creadas antes del 28-12-2026 pueden tener letras: con este botón sale el teclado completo.
    const letras = el('button', { class: 'btn-texto', type: 'button', text: 'Mi clave tiene letras', onclick: () => { c.setAttribute('inputmode', 'text'); letras.remove(); c.focus(); } });
    const err = el('div', { class: 'error' + (msg ? '' : ' oculto'), text: msg || '', role: 'alert' });
    const b = el('button', { class: 'btn ancho', type: 'submit', text: 'Entrar' });
    const f = el('form', { class: 'tarjeta login', novalidate: true },
      el('img', { class: 'logo-grande', src: 'assets/logo-app.png?v=12', alt: '' }),
      el('h1', { text: 'Panel del administrador' }),
      el('p', { class: 'sub', text: 'Horas y bonos del personal SPOT' }),
      el('div', { class: 'no-oficial' }, el('b', { text: 'Aplicación no oficial' }),
        el('p', { text: 'Esta aplicación no es de la empresa. Se hizo para ayudar a los trabajadores a llevar el control de sus horas y bonos.' })),
      el('label', { for: 'adm_u', text: 'Usuario' }), u, el('label', { for: 'adm_c', text: 'Clave (solo números)' }), c, letras, err,
      el('div', { class: 'fila-btn' }, b),
      el('p', { class: 'cambio-app' }, el('a', { href: './', text: 'Volver al ingreso de trabajadores' })),
      HB_API.modo === 'demo' ? el('p', { class: 'nota', text: 'Modo demo: usuario «' + HB_API.ADMIN_DEMO.usuario + '», clave «' + HB_API.ADMIN_DEMO.clave + '». Los datos quedan solo en este navegador.' }) : null);
    f.addEventListener('submit', ev => {
      ev.preventDefault();
      conBoton(b, err, async () => {
        if (!u.value.trim() || !c.value) throw new Error('Escribe tu usuario y tu clave.');
        const r = await HB_API.llamar('hb_admin_login', { p_usuario: u.value, p_clave: c.value });
        if (!r || !r.ok || !r.token) throw new Error((r && r.error) || 'No se pudo entrar.');
        E.token = r.token; sessionStorage.setItem(LLAVE_TOKEN, r.token);
        if (r.debe_cambiar) cambioObligatorio(c.value); else await principal();
      });
    });
    limpiar(app).appendChild(f); (u.value ? c : u).focus();
  }

  // Formulario de cambio de clave (obligatorio tras crear la cuenta por SQL, o voluntario en «Mi cuenta»).
  function formularioClave(actualConocida, alTerminar) {
    const campo = (id, ac, extra) => el('input', Object.assign({ type: 'password', id, autocomplete: ac }, extra));
    const nums = { inputmode: 'numeric', maxlength: 20 };
    // La actual va con teclado completo: si es antigua, puede tener letras.
    const a = campo('cl_a', 'current-password'), n = campo('cl_n', 'new-password', nums), n2 = campo('cl_n2', 'new-password', nums);
    if (actualConocida) a.value = actualConocida;
    const err = errorCaja();
    const b = el('button', { class: 'btn', type: 'submit', text: 'Cambiar mi clave' });
    const f = el('form', { novalidate: true },
      actualConocida ? null : el('label', { for: 'cl_a', text: 'Clave actual' }), actualConocida ? null : a,
      el('label', { for: 'cl_n', text: 'Nueva clave (de 10 a 20 números)' }), n,
      el('label', { for: 'cl_n2', text: 'Repite la nueva clave' }), n2,
      el('p', { class: 'nota', text: 'Solo números. No uses tu RUT, tu teléfono, fechas ni números seguidos. Esta clave da acceso a los datos de todo el personal.' }),
      err, el('div', { class: 'fila-btn' }, b));
    f.addEventListener('submit', ev => {
      ev.preventDefault();
      conBoton(b, err, async () => {
        if (!/^[0-9]{10,20}$/.test(n.value)) throw new Error('La clave nueva debe tener entre 10 y 20 números, sin letras.');
        if (n.value !== n2.value) throw new Error('Las claves nuevas no coinciden.');
        const r = await HB_API.llamar('hb_admin_cambiar_clave', { p_token: E.token, p_actual: a.value, p_nueva: n.value }).catch(e => {
          if (e.codigo === 'HB_SESION') salir(true);
          throw e;
        });
        if (!r || !r.ok) {
          if (r && r.cerrada) { salir(true, r.error); return; }
          throw new Error((r && r.error) || 'No se pudo cambiar la clave.');
        }
        a.value = n.value = n2.value = '';
        aviso('Clave cambiada.');
        if (alTerminar) await alTerminar();
      });
    });
    return f;
  }
  function cambioObligatorio(actualConocida) {
    barra();
    // Igual que al salir: una hoja de claves abierta no se cierra sola.
    document.querySelectorAll('.velo').forEach(v => { if (!v.querySelector('.claves') && v._cerrar) v._cerrar(true); });
    limpiar(app).appendChild(el('div', { class: 'tarjeta login' },
      el('h1', { text: 'Define tu clave definitiva' }),
      el('p', { class: 'sub', text: 'La clave con que se creó la cuenta es provisoria. Cámbiala ahora para poder usar el panel.' }),
      formularioClave(actualConocida, principal)));
  }

  // ---------------- Principal ----------------
  async function principal() {
    barra();
    limpiar(app).appendChild(el('p', { class: 'nota', text: 'Cargando…' }));
    try {
      const info = await api('hb_admin_info');
      if (!info || !info.usuario || !info.hoy) throw new Error('El servidor respondió algo inesperado. Recarga la página.');
      E.info = info;
      if (info.debe_cambiar) return cambioObligatorio();
      const t = await api('hb_admin_trabajadores');
      E.trabajadores = Array.isArray(t) ? t : [];
    } catch (e) {
      if (!sigueDentro(e)) return;
      limpiar(app).append(el('div', { class: 'error', text: e.message }),
        el('div', { class: 'fila-btn' }, el('button', { class: 'btn', type: 'button', text: 'Reintentar', onclick: () => principal() }),
          el('button', { class: 'btn sec', type: 'button', text: 'Salir', onclick: () => salir(false) })));
      return;
    }
    pintar();
  }
  function pintar() {
    if (!E.token || !E.info) return;
    const tabs = [['registros', 'Registros'], ['comparar', 'Comparar con Daily'], ['trabajadores', 'Trabajadores (' + E.trabajadores.length + ')'], ['periodo', 'Cierre de período'], ['cuenta', 'Mi cuenta y respaldo']];
    const nav = el('nav', { class: 'pestanas no-imprimir' }, ...tabs.map(([k, t]) =>
      el('button', { type: 'button', class: E.pestana === k ? 'activa' : '', text: t, onclick: () => { E.pestana = k; if (k === 'registros') E.reg.filas = null; pintar(); } })));
    const cuerpo = el('div');
    if (E.info.version && E.info.version !== HB_API.VERSION_ESQUEMA) {
      cuerpo.appendChild(el('div', { class: 'error', text: 'La página (versión ' + HB_API.VERSION_ESQUEMA + ') y la base de datos (versión ' + E.info.version + ') no coinciden. Vuelve a correr 01_esquema.sql en Supabase y publica de nuevo la carpeta «sitio».' }));
    }
    ({ registros: vRegistros, comparar: vComparar, trabajadores: vTrabajadores, periodo: vPeriodo, cuenta: vCuenta })[E.pestana](cuerpo);
    limpiar(app).append(nav, cuerpo);
  }

  // =================================================================
  //  Registros: lo que anotó cada trabajador (no necesita el Daily)
  // =================================================================
  // Junta cuentas y registros del período: una fila por persona, con totales y sus días.
  function resumenRegistros() {
    const R = E.reg, hoy = E.info.hoy;
    const dias = HB.diasEntre(R.periodo.desde, R.periodo.hasta);
    const exigibles = dias.filter(f => f <= hoy).length;
    const m = new Map();
    const nueva = (rut, t) => {
      const x = { rut, nombre: (t && t.nombre) || HB.formatearRut(rut), cargo: (t && t.cargo) || '', activo: !!t && t.activo, tot: {}, dias: {}, n: 0 };
      HB.NUMERICOS.forEach(k => { x.tot[k.k] = 0; });
      m.set(rut, x); return x;
    };
    E.trabajadores.forEach(t => nueva(t.rut, t));
    for (const r of R.filas) {
      const x = m.get(r.rut) || nueva(r.rut, null);
      x.dias[r.fecha] = r; x.n++;
      HB.NUMERICOS.forEach(k => { x.tot[k.k] += HB.num(r[k.k]); });
    }
    const personas = Array.from(m.values()).filter(x => x.activo || x.n)
      .sort((a, b) => a.nombre.localeCompare(b.nombre) || a.rut.localeCompare(b.rut));
    personas.forEach(x => { x.faltan = Math.max(0, exigibles - x.n); });
    return { personas, dias };
  }
  // Trae los registros del período elegido. Si el usuario cambia de período antes de que llegue, la respuesta vieja se descarta.
  async function cargarRegistros(periodo) {
    const R = E.reg, mio = ++R.seq;
    const ver = E.trabVer;
    const primera = !R.periodo && periodo.desde === HB.periodoDe(E.info.hoy).desde;
    const traer = async p => {
      const r = await api('hb_admin_registros', { p_desde: p.desde, p_hasta: p.hasta });
      if (!Array.isArray(r)) throw new Error('El servidor respondió algo inesperado. Inténtalo de nuevo.');
      return r;
    };
    const [regs, trabs] = await Promise.all([traer(periodo), api('hb_admin_trabajadores')]);
    if (!Array.isArray(trabs)) throw new Error('El servidor respondió algo inesperado. Inténtalo de nuevo.');
    if (mio !== R.seq || !E.token) return false;
    let p = periodo, filas = regs, nota = '';
    if (primera && !regs.length) {
      // Recién partido el período todavía no hay nada: se muestra el anterior si tiene datos.
      const ant = HB.periodoVecino(periodo, -1), previas = await traer(ant);
      if (previas.length) { p = ant; filas = previas; nota = 'El período actual (' + HB.nombrePeriodo(periodo) + ') todavía no tiene días anotados. Se muestra el anterior.'; }
    }
    if (mio !== R.seq || !E.token) return false;
    if (ver === E.trabVer) E.trabajadores = trabs; // si cambiaron las cuentas mientras cargaba, manda lo más nuevo
    R.periodo = p; R.filas = filas; R.nota = nota;
    return true;
  }
  function vRegistros(cont) {
    const R = E.reg, hoy = E.info.hoy, actual = HB.periodoDe(hoy);
    const err = errorCaja();
    const ir = (p) => {
      zona.classList.add('cargando'); err.classList.add('oculto');
      const mio = R.seq + 1;
      cargarRegistros(p).then(si => { if (si && E.pestana === 'registros') pintar(); })
        .catch(e => {
          if (!sigueDentro(e) || mio !== R.seq || !document.contains(zona)) return;
          zona.classList.remove('cargando');
          if (!R.filas) limpiar(zona);
          mostrarError(err, 'No se pudieron cargar los registros: ' + e.message);
        });
    };
    const p = R.periodo || actual;
    const b = (txt, etq, fn, off) => el('button', { class: 'btn sec', type: 'button', text: txt, 'aria-label': etq, title: etq, disabled: off, onclick: fn });
    cont.appendChild(el('div', { class: 'tarjeta periodo no-imprimir' },
      b('◀', 'Período anterior', () => ir(HB.periodoVecino(p, -1))),
      el('strong', { text: 'Período ' + HB.nombrePeriodo(p) }),
      b('▶', 'Período siguiente', () => ir(HB.periodoVecino(p, 1)), p.desde >= actual.desde),
      b('Actualizar', 'Volver a cargar', () => ir(p))));
    const zona = el('div');
    cont.append(err, zona);
    if (!R.filas) { zona.appendChild(el('p', { class: 'nota', text: 'Cargando registros…' })); ir(p); return; }

    const { personas, dias } = resumenRegistros();
    const suma = k => personas.reduce((s, x) => s + x.tot[k], 0);
    const conDatos = personas.filter(x => x.n).length;
    if (R.nota) zona.appendChild(el('p', { class: 'nota-daily', text: R.nota }));
    const texto = el('input', { type: 'search', id: 'r_texto', placeholder: 'Nombre o RUT', value: R.texto });
    const vista = el('select', { id: 'r_vista' }, el('option', { value: 'personas', text: 'Totales por persona' }), el('option', { value: 'dias', text: 'Día por día' }));
    vista.value = R.vista;
    const exportar = el('button', { class: 'btn sec', type: 'button', text: 'Exportar a Excel', onclick: () => conBoton(exportar, err, () => exportarRegistros(personas, p)) });
    const tabla = el('div');
    const refrescar = () => {
      R.texto = texto.value; R.vista = vista.value;
      const visibles = personas.filter(x => coincide(x, R.texto));
      limpiar(tabla).appendChild(R.vista === 'dias' ? tablaDias(visibles) : tablaPersonas(visibles, dias, p));
    };
    [texto, vista].forEach(x => x.addEventListener('input', refrescar));
    zona.appendChild(el('div', { class: 'tarjeta' },
      el('h2', { text: 'Lo que anotó el personal · ' + HB.nombrePeriodo(p) }),
      el('div', { class: 'totales' },
        kpi(conDatos + ' de ' + personas.length, 'personas con anotaciones'), kpi(String(R.filas.length), 'días anotados'),
        ...HB.NUMERICOS.map(k => kpi(HB.fmtNum(suma(k.k)), k.nombre.toLowerCase()))),
      el('p', { class: 'nota', text: 'Esto es lo que anotaron los trabajadores, no lo que se paga. Para revisar si calza con el pago, usa «Comparar con Daily».' }),
      el('div', { class: 'filtros no-imprimir' },
        el('div', {}, el('label', { for: 'r_vista', text: 'Ver' }), vista), el('div', {}, el('label', { for: 'r_texto', text: 'Buscar' }), texto), el('div', {}, exportar)),
      tabla));
    refrescar();
  }
  const celdaNum = v => el('td', { class: 'num' + (v ? '' : ' cero'), text: v ? HB.fmtNum(v) : '0' });
  function tablaPersonas(lista, dias, p) {
    const tb = el('tbody');
    for (const x of lista) {
      const tr = el('tr', { class: 'clic', tabindex: '0', title: 'Ver sus días', onclick: () => detalleRegistros(x, dias, p) },
        el('td', {}, el('b', { text: x.nombre }), el('span', { class: 'ant', text: x.cargo })),
        el('td', { class: 'rut', text: HB.formatearRut(x.rut) }),
        el('td', { class: 'num', text: String(x.n) }), el('td', { class: 'num' + (x.faltan ? ' dif-sin' : ''), text: String(x.faltan) }),
        ...HB.NUMERICOS.map(k => celdaNum(x.tot[k.k])));
      tr.addEventListener('keydown', ev => { if (ev.key === 'Enter') detalleRegistros(x, dias, p); });
      tb.appendChild(tr);
    }
    const tot = k => lista.reduce((s, x) => s + x.tot[k], 0);
    return el('div', {}, el('div', { class: 'tabla-env' }, el('table', {},
      el('thead', {}, el('tr', {}, el('th', { text: 'Trabajador' }), el('th', { text: 'RUT' }), el('th', { class: 'num', text: 'Días anotados' }), el('th', { class: 'num', text: 'Sin anotar' }),
        ...HB.NUMERICOS.map(k => el('th', { class: 'num', text: k.corto })))),
      tb,
      lista.length ? el('tfoot', {}, el('tr', {}, el('td', { colspan: 2, text: 'Total' }), el('td', { class: 'num', text: String(lista.reduce((s, x) => s + x.n, 0)) }), el('td', { class: 'num', text: String(lista.reduce((s, x) => s + x.faltan, 0)) }),
        ...HB.NUMERICOS.map(k => el('td', { class: 'num', text: HB.fmtNum(tot(k.k)) })))) : null)),
      el('p', { class: 'nota', text: E.trabajadores.length ? lista.length + ' personas. Haz clic en una fila para ver sus días.' : 'Todavía no hay cuentas. Créalas en la pestaña «Trabajadores».' }));
  }
  const filaDia = (r, inicio, fin) => el('tr', {}, ...inicio,
    ...HB.CONCEPTOS.map(k => k.tipo === 'texto' ? el('td', { text: r.faena || '' }) : celdaNum(HB.num(r[k.k]))), ...fin);
  const encabezadoDia = (antes, despues) => el('thead', {}, el('tr', {}, ...antes.map(t => el('th', { text: t })),
    ...HB.CONCEPTOS.map(k => el('th', { class: k.tipo === 'texto' ? '' : 'num', text: k.corto })), ...despues.map(t => el('th', { text: t }))));
  function tablaDias(lista) {
    const tb = el('tbody'); let n = 0;
    for (const x of lista) for (const f of Object.keys(x.dias).sort()) {
      const r = x.dias[f]; n++;
      tb.appendChild(filaDia(r, [el('td', { text: x.nombre }), el('td', { text: HB.diaSemana(f) + ' ' + HB.fechaCorta(f) })], [el('td', { text: r.obs || '' })]));
    }
    return el('div', {}, el('div', { class: 'tabla-env' }, el('table', {}, encabezadoDia(['Trabajador', 'Día'], ['Observación']), tb)),
      el('p', { class: 'nota', text: n + ' días anotados.' }));
  }
  function detalleRegistros(x, dias, p) {
    const hoy = E.info.hoy, tb = el('tbody');
    for (const f of dias) {
      const r = x.dias[f];
      if (!r && f > hoy) continue;
      const dia = el('td', { text: HB.diaSemana(f) + ' ' + HB.fechaCorta(f) });
      if (!r) { tb.appendChild(el('tr', {}, dia, el('td', { class: 'dif-sin', colspan: HB.CONCEPTOS.length + 1, text: 'Sin anotar' }))); continue; }
      const extra = el('td', {}, r.obs ? r.obs + ' ' : null);
      if (r.n_cambios > 1) {
        const b = el('button', { class: 'btn sec chico no-imprimir', type: 'button', text: 'Ver ' + r.n_cambios + ' cambios', onclick: () => conBoton(b, null, () => verHistorial(x, f)) });
        extra.appendChild(b);
      }
      tb.appendChild(filaDia(r, [dia], [extra]));
    }
    const hoja = el('div', { class: 'hoja ancha' },
      el('h2', { text: x.nombre }),
      el('p', { class: 'nota', text: HB.formatearRut(x.rut) + (x.cargo ? ' · ' + x.cargo : '') + ' · período ' + HB.nombrePeriodo(p) + ' · ' + x.n + ' días anotados, ' + x.faltan + ' sin anotar.' }),
      el('div', { class: 'tabla-env' }, el('table', {}, encabezadoDia(['Día'], ['Obs. / cambios']), tb,
        el('tfoot', {}, el('tr', {}, el('td', { colspan: 2, text: 'Total' }), ...HB.NUMERICOS.map(k => el('td', { class: 'num', text: HB.fmtNum(x.tot[k.k]) })), el('td', {}))))),
      el('div', { class: 'fila-btn no-imprimir' },
        el('button', { class: 'btn sec', type: 'button', text: 'Imprimir', onclick: () => window.print() }),
        el('button', { class: 'btn', type: 'button', text: 'Cerrar', onclick: () => modal.cerrar(true) })));
    const modal = HB.abrirVelo(hoja, { titulo: 'Registros de ' + x.nombre });
  }
  async function exportarRegistros(personas, p) {
    if (!(await cargarXlsx())) throw new Error('No se pudo cargar el lector de Excel. Revisa tu conexión y recarga la página.');
    const totales = personas.map(x => {
      const o = { Trabajador: x.nombre, RUT: HB.formatearRut(x.rut), Cargo: x.cargo, 'Días anotados': x.n, 'Días sin anotar': x.faltan };
      HB.NUMERICOS.forEach(k => { o[k.nombre] = Math.round(x.tot[k.k] * 100) / 100; }); return o;
    });
    const detalle = personas.flatMap(x => Object.keys(x.dias).sort().map(f => {
      const r = x.dias[f], o = { Trabajador: x.nombre, RUT: HB.formatearRut(x.rut), Fecha: f, Faena: r.faena || '' };
      HB.NUMERICOS.forEach(k => { o[k.nombre] = HB.num(r[k.k]); }); o['Observación'] = r.obs || ''; return o;
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(totales.length ? totales : [{ Resultado: 'Sin personas' }]), 'TOTALES');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detalle.length ? detalle : [{ Resultado: 'Sin registros' }]), 'DIA POR DIA');
    XLSX.writeFile(wb, `REGISTROS HORAS Y BONOS ${p.desde} AL ${p.hasta}.xlsx`);
  }

  // =================================================================
  //  Comparar
  // =================================================================
  function vComparar(cont) {
    const archivo = el('input', { type: 'file', id: 'archivo_daily', accept: '.xlsx,.xlsm', disabled: true });
    const err1 = errorCaja();
    const estadoLector = el('p', { class: 'nota', text: 'Preparando el lector de Excel…' });
    const tarjeta1 = el('div', { class: 'tarjeta' }, el('h2', { text: '1. Cargar el Daily Pago' }),
      el('p', { class: 'nota', text: 'Elige el archivo «DAILY PAGO (AVANCE PERIODO …).xlsx». Se lee aquí mismo, en tu computador: el Excel no se sube a ningún servidor.' }),
      el('label', { for: 'archivo_daily', text: 'Archivo del Daily Pago' }), archivo, estadoLector, err1);
    if (E.errorArchivo) { mostrarError(err1, E.errorArchivo); E.errorArchivo = null; }
    cargarXlsx().then(si => {
      if (si) { archivo.disabled = false; estadoLector.remove(); }
      else { estadoLector.remove(); mostrarError(err1, 'No se pudo cargar el lector de Excel (SheetJS). Revisa tu conexión a internet y recarga la página.'); }
    });
    const leer = (inicio) => {
      E.daily = HB_DAILY.leerDaily(E.buffer, inicio || null, E.archivo);
      E.pideInicio = null; E.rango = rangoSugerido(); E.comp = null;
    };
    archivo.addEventListener('change', async () => {
      const f = archivo.files && archivo.files[0]; if (!f) return;
      err1.classList.add('oculto');
      try {
        if (f.size > 40 * 1024 * 1024) throw new Error('el archivo pesa más de 40 MB; no parece ser el Daily Pago.');
        E.buffer = await f.arrayBuffer(); E.archivo = f.name; E.daily = null; E.comp = null;
        try { leer(null); }
        catch (e) { if (e.codigo !== 'SIN_INICIO') throw e; E.pideInicio = e.message; }
        pintar();
      } catch (e) {
        // Nada del archivo anterior queda en pantalla, y se puede volver a elegir el mismo archivo ya corregido.
        E.daily = null; E.comp = null; E.buffer = null; E.archivo = null; E.pideInicio = null;
        E.errorArchivo = 'No pude leer el archivo: ' + e.message;
        pintar();
      }
    });
    cont.appendChild(tarjeta1);
    if (E.pideInicio && !E.daily) {
      // La hoja no dice el mes: se pide la fecha del primer día para poder leerla.
      const ini = el('input', { type: 'date', id: 'ini_manual' }); const errIni = errorCaja();
      const b = el('button', { class: 'btn', type: 'button', text: 'Leer con esta fecha', onclick: () => {
        errIni.classList.add('oculto');
        if (!ini.value) return mostrarError(errIni, 'Elige la fecha del primer día de la hoja.');
        try { leer(ini.value); pintar(); } catch (e) { mostrarError(errIni, e.message); }
      } });
      cont.appendChild(el('div', { class: 'tarjeta' }, el('h2', { text: 'Falta la fecha de inicio: ' + E.archivo }),
        el('div', { class: 'error', text: E.pideInicio }),
        el('div', { class: 'filtros', style: { marginTop: '10px' } }, el('div', {}, el('label', { for: 'ini_manual', text: 'Fecha del primer día de la hoja' }), ini), el('div', {}, b)), errIni));
    }
    if (E.daily) cont.appendChild(tarjetaDaily());
    if (E.daily) cont.appendChild(tarjetaComparar());
    if (E.comp) cont.appendChild(resultados());
  }
  function rangoSugerido() {
    const d = E.daily, hoy = E.info.hoy;
    let hasta = d.ultimaFechaConHoras || d.hasta;
    if (hasta > hoy) hasta = hoy;
    if (hasta > d.hasta) hasta = d.hasta;
    if (hasta < d.desde) hasta = d.desde;
    return { desde: d.desde, hasta };
  }
  function tarjetaDaily() {
    const d = E.daily;
    const ini = el('input', { type: 'date', id: 'ini_daily', value: d.inicio });
    const releer = el('button', { class: 'btn sec chico', type: 'button', text: 'Releer con esta fecha', onclick: () => {
      if (!ini.value) return aviso('Elige una fecha de inicio.', 'error');
      try { E.daily = HB_DAILY.leerDaily(E.buffer, ini.value, E.archivo); E.rango = rangoSugerido(); E.comp = null; pintar(); }
      catch (e) { aviso(e.message, 'error'); }
    } });
    const conCuenta = new Set(E.trabajadores.map(t => t.rut));
    const sinCuenta = d.personas.filter(p => !conCuenta.has(p.rut)).length;
    return el('div', { class: 'tarjeta' },
      el('h2', { text: 'Daily cargado: ' + d.archivo }),
      el('div', { class: 'totales' },
        kpi(String(d.personas.length), 'personas en el Daily'),
        kpi(HB.fechaCorta(d.desde) + ' → ' + HB.fechaCorta(d.hasta) + ' ' + d.hasta.slice(0, 4), 'período del archivo'),
        kpi(d.ultimaFechaConHoras ? HB.fechaCorta(d.ultimaFechaConHoras) : '—', 'último día con horas'),
        kpi(String(sinCuenta), 'sin cuenta en la app', sinCuenta ? 'ambar' : 'verde')),
      el('div', { class: 'filtros', style: { marginTop: '10px' } },
        el('div', {}, el('label', { for: 'ini_daily', text: 'Inicio del período (deducido de la hoja)' }), ini), el('div', {}, releer)),
      el('p', { class: 'nota', text: 'Hojas leídas: ' + d.hojas.join(', ') + '. Revisa que el período y el año sean los correctos antes de comparar.' }),
      d.noLeidos.length ? el('div', { class: 'error' }, el('b', { text: 'Ojo: no encontré en el archivo las filas de: ' + d.noLeidos.join(', ') + '. ' }), 'Esos conceptos NO se comparan. Puede que haya cambiado el formato del Daily: hay que ajustar el lector antes de confiar en el resultado.') : null,
      d.avisos.length ? el('div', { class: 'avisos-daily' }, el('b', { text: 'Avisos de lectura (' + d.nAvisos + '):' }), ...d.avisos.map(a => el('div', { text: '• ' + a })),
        d.nAvisos > d.avisos.length ? el('div', { text: '… y ' + (d.nAvisos - d.avisos.length) + ' más.' }) : null) : null,
      sinCuenta ? el('p', { class: 'nota', text: 'Para crear las cuentas que faltan, ve a la pestaña Trabajadores.' }) : null);
  }
  function tarjetaComparar() {
    const d = E.daily;
    const desde = el('input', { type: 'date', id: 'cmp_desde', value: E.rango.desde, min: d.desde, max: d.hasta });
    const hasta = el('input', { type: 'date', id: 'cmp_hasta', value: E.rango.hasta, min: d.desde, max: d.hasta });
    const err = errorCaja();
    const comparar = async () => {
      if (!desde.value || !hasta.value || hasta.value < desde.value) throw new Error('Revisa el rango de fechas.');
      if (desde.value < d.desde || hasta.value > d.hasta) throw new Error('El rango debe quedar dentro del período del Daily cargado (' + HB.fechaCorta(d.desde) + ' al ' + HB.fechaCorta(d.hasta) + '). Fuera de esas fechas no hay con qué comparar.');
      E.rango = { desde: desde.value, hasta: hasta.value };
      const [regs, trabs] = await Promise.all([api('hb_admin_registros', { p_desde: desde.value, p_hasta: hasta.value }), api('hb_admin_trabajadores')]);
      if (!Array.isArray(regs) || !Array.isArray(trabs)) throw new Error('El servidor respondió algo inesperado. Inténtalo de nuevo.');
      if (E.daily !== d) return; // mientras respondía se cargó otro archivo
      E.trabajadores = trabs; E.trabVer++;
      E.comp = HB_DAILY.comparar(d, regs, trabs, desde.value, hasta.value);
      pintar();
    };
    const btn = el('button', { class: 'btn', type: 'button', text: 'Comparar', onclick: () => conBoton(btn, err, comparar) });
    const demo = HB_API.modo === 'demo' ? el('button', { class: 'btn sec', type: 'button', text: 'Simular lo que anotarían los trabajadores (solo demo)', onclick: () => conBoton(demo, err, async () => {
      if (!E.trabajadores.length) throw new Error('Primero crea las cuentas en la pestaña Trabajadores.');
      const r = await api('demo_simular', { p_daily: d, p_hasta: hasta.value || E.rango.hasta });
      aviso('Simulados ' + r.registros + ' días anotados.');
      await comparar();
    }) }) : null;
    return el('div', { class: 'tarjeta no-imprimir' }, el('h2', { text: '2. Comparar' }),
      el('div', { class: 'filtros' },
        el('div', {}, el('label', { for: 'cmp_desde', text: 'Desde' }), desde), el('div', {}, el('label', { for: 'cmp_hasta', text: 'Hasta' }), hasta),
        el('div', {}, btn), demo ? el('div', {}, demo) : null),
      el('p', { class: 'nota', text: 'Por defecto compara hasta el último día que el Daily ya tiene horas, para no marcar como diferencia lo que aún no se carga.' }),
      err);
  }

  const ESTADOS = {
    CUADRA: ['Cuadra', 'ok'], DIFERENCIAS: ['Con diferencias', 'crit'], INCOMPLETO: ['Días sin anotar', 'medio'],
    SIN_ANOTAR: ['No ha anotado', 'gris'], SIN_TRABAJO: ['Sin días trabajados', 'gris'], SIN_CUENTA: ['Sin cuenta', 'gris'], NO_EN_DAILY: ['No está en el Daily', 'medio']
  };

  function resultados() {
    const c = E.comp, F = E.filtro;
    const cuenta = k => c.resumen.filter(r => r.estado === k).length;
    const totDif = c.filas.filter(f => f.tipo !== 'SIN_REGISTRO').length;
    const caja = el('div', { class: 'tarjeta' },
      el('h2', { text: `Resultado ${HB.fechaCorta(c.desde)} → ${HB.fechaCorta(c.hasta)} ${c.hasta.slice(0, 4)}` }),
      el('p', { class: 'nota-daily', text: 'El Daily Pago siempre manda. «Diferencia» = lo que anotó el trabajador menos lo que dice el Daily. Úsalo para revisar o conversar, no para cambiar el pago automáticamente.' }),
      el('div', { class: 'totales', style: { marginTop: '10px' } },
        kpi(String(cuenta('CUADRA')), 'cuadran', 'verde'), kpi(String(cuenta('DIFERENCIAS')), 'con diferencias', 'rojo'),
        kpi(String(cuenta('INCOMPLETO')), 'con días sin anotar', 'ambar'), kpi(String(cuenta('SIN_ANOTAR')), 'no han anotado'),
        kpi(String(cuenta('SIN_CUENTA')), 'sin cuenta'), kpi(String(totDif), 'diferencias en total', totDif ? 'rojo' : 'verde')));

    const texto = el('input', { type: 'search', id: 'f_texto', placeholder: 'Nombre o RUT', value: F.texto });
    const vista = el('select', { id: 'f_vista' }, el('option', { value: 'resumen', text: 'Resumen por persona' }), el('option', { value: 'lista', text: 'Lista de diferencias' }));
    vista.value = F.vista;
    const filtroEstado = el('select', { id: 'f_estado' }, el('option', { value: '', text: 'Todos los estados' }), ...Object.entries(ESTADOS).map(([k, [t]]) => el('option', { value: k, text: t })));
    filtroEstado.value = F.estado;
    const filtroTipo = el('select', { id: 'f_tipo' }, el('option', { value: '', text: 'Todos los tipos' }), ...Object.entries(HB_DAILY.TIPOS).filter(([k]) => k !== 'OK').map(([k, t]) => el('option', { value: k, text: t })));
    filtroTipo.value = F.tipo;
    const filtroConc = el('select', { id: 'f_conc' }, el('option', { value: '', text: 'Todos los conceptos' }), ...HB.CONCEPTOS.map(x => el('option', { value: x.k, text: x.nombre })));
    filtroConc.value = F.concepto;
    const exportar = el('button', { class: 'btn sec', type: 'button', text: 'Exportar a Excel', onclick: () => conBoton(exportar, null, async () => exportarExcel()) });
    const zona = el('div');
    const cEstado = el('div', {}, el('label', { for: 'f_estado', text: 'Estado' }), filtroEstado);
    const cTipo = el('div', {}, el('label', { for: 'f_tipo', text: 'Tipo' }), filtroTipo);
    const cConc = el('div', {}, el('label', { for: 'f_conc', text: 'Concepto' }), filtroConc);
    const refrescar = () => {
      F.texto = texto.value; F.vista = vista.value; F.estado = filtroEstado.value; F.tipo = filtroTipo.value; F.concepto = filtroConc.value;
      cEstado.classList.toggle('oculto', F.vista !== 'resumen');
      cTipo.classList.toggle('oculto', F.vista !== 'lista');
      cConc.classList.toggle('oculto', F.vista !== 'lista');
      limpiar(zona).appendChild(F.vista === 'resumen' ? tablaResumen() : tablaLista());
    };
    [texto, vista, filtroEstado, filtroTipo, filtroConc].forEach(x => x.addEventListener('input', refrescar));
    caja.append(
      el('div', { class: 'filtros no-imprimir', style: { marginTop: '12px' } },
        el('div', {}, el('label', { for: 'f_vista', text: 'Ver' }), vista), el('div', {}, el('label', { for: 'f_texto', text: 'Buscar' }), texto),
        cEstado, cTipo, cConc, el('div', {}, exportar)),
      zona);
    refrescar();
    return caja;
  }
  // Busca por nombre o por RUT (completo o parcial, con o sin puntos ni dígito verificador).
  function coincide(r, texto) {
    const t = (texto === undefined ? E.filtro.texto : texto).trim().toUpperCase();
    if (!t) return true;
    if (r.nombre.toUpperCase().includes(t)) return true;
    const dig = HB.soloDigitos(t);
    return dig.length >= 3 && HB.soloDigitos(r.rut).includes(dig);
  }
  function tablaResumen() {
    const filas = E.comp.resumen.filter(r => coincide(r) && (!E.filtro.estado || r.estado === E.filtro.estado));
    const par = (k) => [el('th', { class: 'num', text: k.corto + ' Daily' }), el('th', { class: 'num', text: k.corto + ' anotó' })];
    const conceptosTabla = HB.NUMERICOS.filter(k => E.comp.conceptos.includes(k.k) && E.comp.resumen.some(r => r.tot[k.k].daily || r.tot[k.k].app));
    const tb = el('tbody');
    for (const r of filas) {
      const [et, cls] = ESTADOS[r.estado] || [r.estado, 'gris'];
      const tr = el('tr', { class: 'clic', tabindex: '0', title: 'Ver el detalle día a día', onclick: () => detalle(r) },
        el('td', {}, el('b', { text: r.nombre }), el('span', { class: 'ant', text: r.cargo || '' })),
        el('td', { class: 'rut', text: HB.formatearRut(r.rut) }),
        el('td', {}, el('span', { class: 'chip ' + cls, text: et })),
        el('td', { class: 'num', text: r.diasConTrabajo + ' / ' + r.diasAnotados }),
        el('td', { class: 'num' + (r.sinRegistro ? ' dif-sin' : ''), text: String(r.sinRegistro) }),
        el('td', { class: 'num' + (r.nDif ? ' dif-menos' : ''), text: String(r.nDif) }),
        ...conceptosTabla.flatMap(k => {
          const d = r.tot[k.k].daily, a = r.tot[k.k].app;
          const cl = !r.diasAnotados || Math.abs(d - a) < 0.05 ? '' : (a > d ? ' dif-mas' : ' dif-menos');
          return [el('td', { class: 'num', text: HB.fmtNum(d) }), el('td', { class: 'num' + cl, text: r.diasAnotados ? HB.fmtNum(a) : '—' })];
        }));
      tr.addEventListener('keydown', ev => { if (ev.key === 'Enter') detalle(r); });
      tb.appendChild(tr);
    }
    return el('div', {},
      leyenda(),
      el('div', { class: 'tabla-env' }, el('table', {},
        el('thead', {}, el('tr', {}, el('th', { text: 'Trabajador' }), el('th', { text: 'RUT' }), el('th', { text: 'Estado' }),
          el('th', { class: 'num', text: 'Días trab. Daily / anotados' }), el('th', { class: 'num', text: 'Sin anotar' }), el('th', { class: 'num', text: 'Dif.' }),
          ...conceptosTabla.flatMap(par))),
        tb)),
      el('p', { class: 'nota', text: filas.length + ' personas. Haz clic en una fila para ver el detalle día a día.' }));
  }
  function leyenda() {
    return el('div', { class: 'leyenda' },
      el('span', {}, el('i', { class: 'ley-mas' }), 'anotó MÁS que el Daily'),
      el('span', {}, el('i', { class: 'ley-menos' }), 'anotó MENOS que el Daily / faena distinta'),
      el('span', {}, el('i', { class: 'ley-sin' }), 'día trabajado según Daily que no anotó'));
  }
  function tablaLista() {
    const F = E.filtro;
    const filas = E.comp.filas.filter(f => coincide(f) && (!F.tipo || f.tipo === F.tipo) && (!F.concepto || f.k === F.concepto));
    const max = 3000;
    const tb = el('tbody');
    for (const f of filas.slice(0, max)) {
      const cls = f.tipo === 'MAS' ? 'dif-mas' : (f.tipo === 'SIN_REGISTRO' ? 'dif-sin' : 'dif-menos');
      tb.appendChild(el('tr', {},
        el('td', { text: f.nombre }), el('td', { text: HB.diaSemana(f.fecha) + ' ' + HB.fechaCorta(f.fecha) }), el('td', { text: f.concepto }),
        el('td', { class: 'num', text: typeof f.daily === 'number' ? HB.fmtNum(f.daily) : f.daily }),
        el('td', { class: 'num ' + cls, text: typeof f.app === 'number' ? HB.fmtNum(f.app) : f.app }),
        el('td', { class: 'num', text: f.dif === null ? '' : (f.dif > 0 ? '+' : '') + HB.fmtNum(f.dif) }),
        el('td', { text: HB_DAILY.TIPOS[f.tipo] }), el('td', { text: f.obs || '' })));
    }
    return el('div', {},
      el('div', { class: 'tabla-env' }, el('table', {},
        el('thead', {}, el('tr', {}, ...['Trabajador', 'Fecha', 'Concepto', 'Daily (manda)', 'Anotó', 'Diferencia', 'Tipo', 'Observación del trabajador'].map((t, i) => el('th', { class: i >= 3 && i <= 5 ? 'num' : '', text: t })))),
        tb)),
      el('p', { class: 'nota', text: filas.length > max ? `Se muestran ${max} de ${filas.length}. Usa los filtros o exporta a Excel para ver todo.` : filas.length + ' filas.' }));
  }

  // Detalle día a día de una persona
  function detalle(r) {
    const cols = HB.CONCEPTOS;
    const tb = el('tbody');
    for (const f of E.comp.fechas) {
      const c = r.dias[f]; const d = c.daily || {}; const a = c.app;
      const sinReg = c.difs.includes('SIN_REGISTRO');
      const tds = cols.map(k => {
        const dv = k.tipo === 'texto' ? (d.faena || '') : (d[k.k] || 0);
        const av = a ? (k.tipo === 'texto' ? HB.normalizarFaena(a.faena) : HB.num(a[k.k])) : null;
        // Quien no está en el Daily no trae diferencias por concepto: igual se muestra lo que anotó.
        const hay = c.difs.includes(k.k) || (!c.daily && !!a && !!av);
        let cls = k.tipo === 'texto' ? '' : 'num';
        if (sinReg) cls += ' dif-sin';
        else if (hay) cls += k.tipo === 'texto' ? ' dif-menos' : (av > dv ? ' dif-mas' : ' dif-menos');
        const txt = k.tipo === 'texto' ? (dv || (hay ? '(vacío)' : '')) : (dv || hay ? HB.fmtNum(dv) : '');
        return el('td', { class: cls }, txt, hay ? el('span', { class: 'ant', text: 'anotó ' + (k.tipo === 'texto' ? (av || '(vacío)') : HB.fmtNum(av)) }) : null);
      });
      const extra = el('td', {});
      if (a && a.obs) extra.appendChild(el('span', { text: a.obs + ' ' }));
      if (a && a.n_cambios > 1) {
        const b = el('button', { class: 'btn sec chico no-imprimir', type: 'button', text: 'Ver ' + a.n_cambios + ' cambios', onclick: () => conBoton(b, null, () => verHistorial(r, f)) });
        extra.appendChild(b);
      }
      tb.appendChild(el('tr', {}, el('td', { text: HB.diaSemana(f) + ' ' + HB.fechaCorta(f) }), ...tds,
        el('td', { text: a ? (c.difs.includes('NO_EN_DAILY') ? 'Sí (no está en el Daily)' : 'Sí') : (sinReg ? 'No anotó' : '') }), extra));
    }
    const hoja = el('div', { class: 'hoja ancha' },
      el('h2', { text: r.nombre }),
      el('p', { class: 'nota', text: HB.formatearRut(r.rut) + (r.cargo ? ' · ' + r.cargo : '') + ' · ' + HB.fechaCorta(E.comp.desde) + ' al ' + HB.fechaCorta(E.comp.hasta) + ' ' + E.comp.hasta.slice(0, 4) + ' · cada celda muestra lo que dice el Daily (manda); si el trabajador anotó otra cosa aparece debajo.' }),
      leyenda(),
      el('div', { class: 'tabla-env' }, el('table', {},
        el('thead', {}, el('tr', {}, el('th', { text: 'Día' }), ...cols.map(k => el('th', { class: k.tipo === 'texto' ? '' : 'num', text: k.corto })), el('th', { text: 'Anotó' }), el('th', { text: 'Obs. / cambios' }))),
        tb)),
      el('div', { class: 'fila-btn no-imprimir' },
        el('button', { class: 'btn sec', type: 'button', text: 'Imprimir', onclick: () => window.print() }),
        el('button', { class: 'btn', type: 'button', text: 'Cerrar', onclick: () => modal.cerrar(true) })));
    const modal = HB.abrirVelo(hoja, { titulo: 'Detalle de ' + r.nombre });
  }
  async function verHistorial(r, fecha) {
    const h = await api('hb_admin_historial', { p_rut: r.rut, p_fecha: fecha });
    if (!Array.isArray(h)) throw new Error('El servidor respondió algo inesperado.');
    const tb = el('tbody', {}, ...h.map(x => el('tr', {},
      el('td', { text: HB.fechaHora(x.cuando) }), el('td', { text: x.accion === 'BORRAR' ? 'Borró' : (x.antes ? 'Corrigió' : 'Anotó') }),
      el('td', { text: x.antes ? HB_DAILY.resumenDia(x.antes) || '(vacío)' : '—' }),
      el('td', { text: x.despues ? HB_DAILY.resumenDia(x.despues) || '(vacío)' : '(borrado)' }))));
    const hoja = el('div', { class: 'hoja ancha' }, el('h2', { text: 'Cambios de ' + r.nombre + ' · ' + HB.fechaLarga(fecha) }),
      el('div', { class: 'tabla-env' }, el('table', {},
        el('thead', {}, el('tr', {}, ...['Cuándo', 'Acción', 'Antes', 'Después'].map(t => el('th', { text: t })))), tb)),
      el('div', { class: 'fila-btn no-imprimir' }, el('button', { class: 'btn', type: 'button', text: 'Cerrar', onclick: () => modal.cerrar(true) })));
    const modal = HB.abrirVelo(hoja, { titulo: 'Historial de cambios' });
  }

  function exportarExcel() {
    const c = E.comp;
    const resumen = c.resumen.map(r => {
      const o = { Trabajador: r.nombre, RUT: HB.formatearRut(r.rut), Cargo: r.cargo, Estado: (ESTADOS[r.estado] || [r.estado])[0],
        'Días trabajados (Daily)': r.diasConTrabajo, 'Días anotados': r.diasAnotados, 'Días sin anotar': r.sinRegistro, 'N° diferencias': r.nDif };
      HB.NUMERICOS.forEach(k => { o[k.nombre + ' · Daily'] = r.tot[k.k].daily; o[k.nombre + ' · Anotó'] = r.diasAnotados ? r.tot[k.k].app : null; });
      return o;
    });
    const lista = c.filas.map(f => ({ Trabajador: f.nombre, RUT: HB.formatearRut(f.rut), Fecha: f.fecha, Concepto: f.concepto,
      'Daily (manda)': f.daily, 'Anotó': f.app, Diferencia: f.dif, Tipo: HB_DAILY.TIPOS[f.tipo], 'Observación': f.obs || '' }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(resumen.length ? resumen : [{ Resultado: 'Sin personas' }]), 'RESUMEN');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lista.length ? lista : [{ Resultado: 'Sin diferencias' }]), 'DIFERENCIAS');
    XLSX.writeFile(wb, `COMPARACION HORAS Y BONOS ${c.desde} AL ${c.hasta}.xlsx`);
  }

  // =================================================================
  //  Trabajadores
  // =================================================================
  // Crea/actualiza cuentas de a 10 por llamada (rápido y sin pasar el tiempo
  // máximo del servidor). Las claves que ya llegaron se muestran SIEMPRE,
  // aunque una tanda posterior falle.
  async function importarLista(lista, titulo, avance) {
    const nuevos = []; let act = 0, rech = 0, falla = null;
    const yaExistian = new Set(E.trabajadores.map(t => t.rut));
    const sinClave = [];
    for (let i = 0; i < lista.length; i += 10) {
      if (avance) avance(Math.min(i + 10, lista.length), lista.length);
      const ruts = lista.slice(i, i + 10).map(p => HB.normalizarRut(p.rut));
      try {
        const r = await api('hb_admin_importar', { p_lista: lista.slice(i, i + 10) });
        if (!r || !Array.isArray(r.nuevos)) throw new Error('El servidor respondió algo inesperado.');
        nuevos.push(...r.nuevos); act += r.actualizados || 0; rech += (r.rechazados || []).length;
        // Cuentas de una tanda anterior sin respuesta que ahora vuelven como «ya existía»: quedaron creadas y faltan en la hoja.
        const llegaron = new Set(r.nuevos.concat(r.rechazados || []).map(x => HB.normalizarRut(x && x.rut)));
        ruts.forEach(x => { if (dudosos.has(x) && !llegaron.has(x)) sinClave.push(x); dudosos.delete(x); });
      } catch (e) {
        // Sin respuesta no se sabe si el servidor alcanzó a crear la tanda: se anota para incluirla en la hoja al continuar.
        if (e.codigo === 'HB_RED') ruts.forEach(x => { if (!yaExistian.has(x)) dudosos.add(x); });
        falla = e; break;
      }
    }
    // No se les repone la clave: es la de su RUT y puede que ya la hayan cambiado.
    for (const x of sinClave) {
      nuevos.push({ rut: x, nombre: lista.find(p => HB.normalizarRut(p.rut) === x).nombre, pin: HB.pinInicial(x) });
      act = Math.max(0, act - 1);
    }
    if (nuevos.length) hojaClaves(nuevos, titulo);
    if (E.token) { await refrescarTrabajadores(); pintar(); }
    if (falla) throw new Error('Se alcanzó a crear ' + nuevos.length + ' cuentas y luego falló: ' + falla.message + ' Vuelve a apretar el botón para continuar con las que faltan (las ya creadas no cambian).');
    aviso(`${nuevos.length} cuentas nuevas, ${act} actualizadas${rech ? ', ' + rech + ' rechazadas' : ''}.`);
    return nuevos.length;
  }
  // Genera claves nuevas para varias personas, una por una, sin perder las que ya salieron.
  async function nuevasClaves(personas, titulo, avance) {
    const claves = []; let falla = null;
    for (let i = 0; i < personas.length; i++) {
      if (avance) avance(i + 1, personas.length);
      try {
        const r = await api('hb_admin_reset_pin', { p_rut: personas[i].rut });
        if (!r || !r.pin) throw new Error('El servidor respondió algo inesperado.');
        claves.push(r);
      } catch (e) { falla = e; break; }
    }
    if (claves.length) hojaClaves(claves, titulo);
    if (E.token) { await refrescarTrabajadores(); pintar(); }
    if (falla) throw new Error('Se generaron ' + claves.length + ' de ' + personas.length + ' claves y luego falló: ' + falla.message);
  }

  function vTrabajadores(cont) {
    const err = errorCaja();
    const importar = el('button', { class: 'btn', type: 'button', text: 'Crear / actualizar cuentas desde el Daily cargado', disabled: !E.daily, onclick: () => conBoton(importar, err, async () => {
      const lista = E.daily.personas.map(p => ({ rut: p.rut, nombre: p.nombre, cargo: p.cargo }));
      await importarLista(lista, 'Claves iniciales de las cuentas nuevas', (i, n) => { importar.textContent = 'Creando cuentas… ' + i + ' de ' + n; });
    }) });
    const rut = el('input', { type: 'text', id: 'nt_rut', placeholder: '12.345.678-9' });
    const nombre = el('input', { type: 'text', id: 'nt_nombre', placeholder: 'APELLIDOS NOMBRES', maxlength: 120 });
    const cargo = el('input', { type: 'text', id: 'nt_cargo', placeholder: 'Cargo (opcional)', maxlength: 120 });
    const agregar = el('button', { class: 'btn sec', type: 'button', text: 'Agregar', onclick: () => conBoton(agregar, err, async () => {
      const r = HB.normalizarRut(rut.value);
      if (!HB.rutValido(r)) throw new Error('RUT no válido.');
      if (!nombre.value.trim()) throw new Error('Falta el nombre.');
      const n = await importarLista([{ rut: r, nombre: nombre.value.trim().toUpperCase(), cargo: cargo.value.trim().toUpperCase() }], 'Clave inicial');
      if (!n) aviso('Esa persona ya tenía cuenta: se actualizó su nombre y cargo.');
    }) });
    cont.appendChild(el('div', { class: 'tarjeta no-imprimir' }, el('h2', { text: 'Cuentas de los trabajadores' }),
      el('p', { class: 'nota', text: 'Cada trabajador entra con su RUT y una clave de 6 números. La clave inicial son los 6 primeros números de su RUT. Puede cambiarla cuando quiera; mientras no lo haga, cualquiera que sepa su RUT puede entrar a su cuenta, así que conviene pedirles que la cambien el primer día.' }),
      el('div', { class: 'fila-btn' }, importar),
      !E.daily ? el('p', { class: 'nota', text: 'Para importar a todos, primero carga el Daily en la pestaña «Comparar con Daily».' }) : null,
      el('div', { class: 'filtros', style: { marginTop: '12px' } },
        el('div', {}, el('label', { for: 'nt_rut', text: 'RUT' }), rut), el('div', { class: 'ancho-260' }, el('label', { for: 'nt_nombre', text: 'Nombre' }), nombre),
        el('div', {}, el('label', { for: 'nt_cargo', text: 'Cargo' }), cargo), el('div', {}, agregar)),
      err));

    const tb = el('tbody');
    for (const t of E.trabajadores) {
      const est = [];
      if (!t.activo) est.push(el('span', { class: 'chip gris', text: 'Desactivado' }));
      if (t.bloqueado) est.push(el('span', { class: 'chip crit', text: 'Bloqueado hasta ' + HB.fechaHora(t.bloqueado_hasta), title: 'Por intentos fallidos. «Reponer clave» lo desbloquea.' }));
      if (t.activo && t.debe_cambiar) est.push(el('span', { class: 'chip medio', text: t.ultimo_acceso ? 'Usa la clave de su RUT' : 'No ha entrado' }));
      if (t.activo && !t.debe_cambiar && !t.bloqueado) est.push(el('span', { class: 'chip ok', text: 'Activo' }));
      if (t.fallos >= 3 && !t.bloqueado) est.push(el('span', { class: 'chip medio', text: t.fallos + ' intentos fallidos' }));
      const bClave = el('button', { class: 'btn sec chico', type: 'button', text: 'Reponer clave', onclick: () => conBoton(bClave, null, async () => {
        if (!confirm(`¿Reponer la clave de ${t.nombre}? Volverá a ser los 6 primeros números de su RUT y la actual dejará de servir.`)) return;
        await nuevasClaves([t], 'Clave repuesta');
      }) });
      const bActivo = el('button', { class: 'btn chico ' + (t.activo ? 'peligro' : 'sec'), type: 'button', text: t.activo ? 'Desactivar' : 'Activar', onclick: () => conBoton(bActivo, null, async () => {
        if (t.activo && !confirm(`¿Desactivar a ${t.nombre}? No podrá entrar (sus registros se conservan).`)) return;
        await api('hb_admin_set_activo', { p_rut: t.rut, p_activo: !t.activo });
        await refrescarTrabajadores(); pintar();
      }) });
      tb.appendChild(el('tr', {},
        el('td', { text: t.nombre }), el('td', { class: 'rut', text: HB.formatearRut(t.rut) }), el('td', { text: t.cargo || '' }),
        el('td', {}, ...est), el('td', { text: HB.fechaHora(t.ultimo_acceso) }), el('td', { class: 'num', text: String(t.n_registros) }),
        el('td', { text: HB.fechaHora(t.ultimo_registro) }),
        el('td', { class: 'no-imprimir' }, bClave, ' ', bActivo)));
    }
    cont.appendChild(el('div', { class: 'tarjeta' }, el('h2', { text: E.trabajadores.length + ' cuentas' }),
      el('div', { class: 'tabla-env' }, el('table', {},
        el('thead', {}, el('tr', {}, ...['Nombre', 'RUT', 'Cargo', 'Estado', 'Último ingreso', 'Días anotados', 'Última anotación', ''].map(x => el('th', { text: x })))),
        tb))));
  }

  function linkTrabajador() {
    const l = String(CFG.linkApp || '').trim();
    if (l) return { link: l, provisorio: false };
    const esLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    return { link: location.origin + location.pathname.replace(/[^/]*$/, '') + 'index.html', provisorio: esLocal };
  }
  // Hoja con claves recién generadas. No se cierra tocando fuera ni al vencer la sesión, y Escape pregunta antes.
  function hojaClaves(lista, titulo) {
    const { link, provisorio } = linkTrabajador();
    const tb = el('tbody', {}, ...lista.map(x => el('tr', {},
      el('td', { text: x.nombre }), el('td', { class: 'rut', text: HB.formatearRut(x.rut) }), el('td', { class: 'pin', text: x.pin }), el('td', { text: '______________' }))));
    const hoja = el('div', { class: 'hoja ancha claves' },
      el('h2', { text: titulo + ' (' + lista.length + ')' }),
      el('p', { class: 'nota-daily', text: 'Cada trabajador entra en ' + link + ' con su RUT y esta clave (los 6 primeros números de su RUT). Pídele que la cambie el primer día con el botón «Cambiar mi clave».' }),
      provisorio ? el('div', { class: 'error no-imprimir', text: 'Ojo: ese link es el de tu computador (prueba). Antes de imprimir para entregar, escribe el link público en config.js (linkApp).' }) : null,
      el('div', { class: 'tabla-env' }, el('table', {},
        el('thead', {}, el('tr', {}, el('th', { text: 'Nombre' }), el('th', { text: 'RUT' }), el('th', { text: 'Clave inicial' }), el('th', { text: 'Firma recepción' }))), tb)),
      el('div', { class: 'fila-btn no-imprimir' },
        el('button', { class: 'btn', type: 'button', text: 'Imprimir', onclick: () => window.print() }),
        el('button', { class: 'btn sec', type: 'button', text: 'Cerrar', onclick: () => modal.cerrar(false) })));
    const modal = HB.abrirVelo(hoja, { titulo, cierreFuera: false, puedeCerrar: () => confirm('¿Cerrar la hoja? Si la vas a imprimir para la firma, hazlo antes: no se vuelve a mostrar.') });
  }

  // =================================================================
  //  Cierre de período
  // =================================================================
  const NOMBRE_ACCION = {
    CIERRE: 'Cierre de período', REAPERTURA: 'Reapertura de período', IMPORTAR: 'Creación / actualización de cuentas',
    NUEVA_CLAVE: 'Repuso la clave de un trabajador', ACTIVAR: 'Activó cuenta', DESACTIVAR: 'Desactivó cuenta',
    CAMBIO_CLAVE_ADMIN: 'Cambió su clave de administrador', CLAVE_REPUESTA_POR_SQL: 'Clave de administrador repuesta por SQL'
  };
  function detalleAccion(x) {
    const d = x.detalle || {};
    if (x.accion === 'CIERRE' || x.accion === 'REAPERTURA') return (d.antes && d.antes > '2000-01-01' ? HB.fechaLarga(d.antes) : 'todo abierto') + ' → ' + (d.despues ? HB.fechaLarga(d.despues) : '');
    if (x.accion === 'IMPORTAR') return `${d.nuevos || 0} nuevas, ${d.actualizados || 0} actualizadas, ${d.rechazados || 0} rechazadas`;
    if (d.rut) { const t = E.trabajadores.find(y => y.rut === d.rut); return (t ? t.nombre + ' · ' : '') + HB.formatearRut(d.rut); }
    return '';
  }
  function vPeriodo(cont) {
    const actual = E.info.cerrado_hasta, hoy = E.info.hoy;
    const pAnt = HB.periodoVecino(HB.periodoDe(hoy), -1);
    const abierto = !(actual > '2000-01-01');
    const f = el('input', { type: 'date', id: 'cierre_f', value: abierto ? pAnt.hasta : actual, max: hoy });
    const err = errorCaja();
    const guardar = el('button', { class: 'btn', type: 'button', text: 'Cerrar hasta esta fecha', onclick: () => conBoton(guardar, err, async () => {
      if (!f.value) throw new Error('Elige una fecha.');
      if (f.value > hoy) throw new Error('No se puede cerrar una fecha futura (hoy es ' + HB.fechaLarga(hoy) + ').');
      if (f.value < '2000-01-01') throw new Error('Revisa el año de la fecha.');
      if (f.value === actual) throw new Error('Ya está cerrado hasta esa fecha.');
      const reabre = !abierto && f.value < actual;
      const texto = reabre
        ? `Vas a REABRIR días que hoy están cerrados: los trabajadores podrán volver a modificar desde el ${HB.fechaLarga(HB.sumarDias(f.value, 1))}. ¿Continuar?`
        : `Los trabajadores no podrán modificar ningún día hasta el ${HB.fechaLarga(f.value)} inclusive. ¿Continuar?`;
      if (!confirm(texto)) return;
      const r = await api('hb_admin_cierre', { p_fecha: f.value });
      if (!r || !r.cerrado_hasta) throw new Error('El servidor respondió algo inesperado.');
      E.info.cerrado_hasta = r.cerrado_hasta; E.auditoria = null;
      aviso((reabre ? 'Reabierto. Ahora está cerrado hasta el ' : 'Período cerrado hasta el ') + HB.fechaCorta(r.cerrado_hasta) + '.'); pintar();
    }) });
    // Con todo abierto (primer uso) no es un atraso: basta la nota de más abajo.
    const atrasado = !abierto && actual < HB.periodoVecino(pAnt, -1).hasta;
    cont.appendChild(el('div', { class: 'tarjeta' }, el('h2', { text: 'Cierre de período' }),
      el('p', {}, 'Hoy los días están cerrados hasta el: ', el('b', { text: abierto ? 'ninguno (todo abierto)' : HB.fechaLarga(actual) })),
      atrasado ? el('div', { class: 'error', text: 'El cierre está atrasado: hay períodos ya pagados que los trabajadores todavía pueden modificar. Conviene cerrar hasta el ' + HB.fechaLarga(pAnt.hasta) + ' una vez pagado ese período.' }) : null,
      el('p', { class: 'nota', text: 'Cuando el Daily Pago de un período ya se pagó, ciérralo: así nadie corrige días antiguos después del pago. Los trabajadores igual pueden ver lo que anotaron. Puedes reabrir eligiendo una fecha anterior; cada cierre y reapertura queda registrado abajo.' }),
      el('div', { class: 'filtros' }, el('div', {}, el('label', { for: 'cierre_f', text: 'Cerrar hasta (inclusive)' }), f), el('div', {}, guardar)),
      el('p', { class: 'nota', text: 'Sugerencia: el período anterior terminó el ' + HB.fechaLarga(pAnt.hasta) + '.' }), err));

    const zona = el('div', {}, el('p', { class: 'nota', text: 'Cargando registro…' }));
    cont.appendChild(el('div', { class: 'tarjeta' }, el('h2', { text: 'Registro de acciones del administrador' }),
      el('p', { class: 'nota', text: 'Últimas 200 acciones: cierres, reaperturas, cuentas creadas, claves nuevas. Sirve de respaldo si alguien pregunta quién hizo qué y cuándo.' }), zona));
    const pintarAud = a => {
      if (!a.length) return limpiar(zona).appendChild(el('p', { class: 'nota', text: 'Todavía no hay acciones registradas.' }));
      limpiar(zona).appendChild(el('div', { class: 'tabla-env' }, el('table', {},
        el('thead', {}, el('tr', {}, ...['Cuándo', 'Quién', 'Acción', 'Detalle'].map(t => el('th', { text: t })))),
        el('tbody', {}, ...a.map(x => el('tr', {}, el('td', { text: HB.fechaHora(x.cuando) }), el('td', { text: x.admin }),
          el('td', { text: NOMBRE_ACCION[x.accion] || x.accion }), el('td', { text: detalleAccion(x) })))))));
    };
    if (E.auditoria) pintarAud(E.auditoria); // lo último conocido, mientras llega la lista al día
    api('hb_admin_auditoria').then(a => { E.auditoria = Array.isArray(a) ? a : []; if (document.contains(zona)) pintarAud(E.auditoria); })
      .catch(e => { if (sigueDentro(e) && document.contains(zona)) limpiar(zona).appendChild(el('div', { class: 'error', text: 'No se pudo cargar el registro: ' + e.message })); });
  }

  // =================================================================
  //  Mi cuenta y respaldo
  // =================================================================
  // Descarga todo lo anotado en los últimos ~13 meses (de a 100 días por llamada).
  async function descargarRespaldo(avance) {
    if (!(await cargarXlsx())) throw new Error('No se pudo cargar el lector de Excel. Revisa tu conexión y recarga la página.');
    const hoy = E.info.hoy; const registros = [];
    const tramos = 4;
    for (let i = 0; i < tramos; i++) {
      if (avance) avance(i + 1, tramos);
      const hasta = HB.sumarDias(hoy, -i * 100), desde = HB.sumarDias(hasta, -99);
      const r = await api('hb_admin_registros', { p_desde: desde, p_hasta: hasta });
      if (!Array.isArray(r)) throw new Error('El servidor respondió algo inesperado.');
      registros.push(...r);
    }
    const trabs = await api('hb_admin_trabajadores'); const aud = await api('hb_admin_auditoria');
    const nombres = new Map(trabs.map(t => [t.rut, t.nombre]));
    registros.sort((a, b) => a.rut.localeCompare(b.rut) || a.fecha.localeCompare(b.fecha));
    const hojaReg = registros.map(r => {
      const o = { RUT: HB.formatearRut(r.rut), Trabajador: nombres.get(r.rut) || '', Fecha: r.fecha, Faena: r.faena || '' };
      HB.NUMERICOS.forEach(k => { o[k.nombre] = HB.num(r[k.k]); });
      o['Observación'] = r.obs || ''; o['Anotado el'] = HB.fechaHora(r.creado); o['Última corrección'] = HB.fechaHora(r.actualizado); o['N° de cambios'] = r.n_cambios;
      return o;
    });
    const hojaTrab = trabs.map(t => ({ RUT: HB.formatearRut(t.rut), Nombre: t.nombre, Cargo: t.cargo || '', Activo: t.activo ? 'Sí' : 'No',
      'Cambió su clave inicial': t.debe_cambiar ? 'No' : 'Sí', 'Último ingreso': HB.fechaHora(t.ultimo_acceso), 'Días anotados': t.n_registros }));
    const hojaAud = (Array.isArray(aud) ? aud : []).map(x => ({ 'Cuándo': HB.fechaHora(x.cuando), 'Quién': x.admin, 'Acción': NOMBRE_ACCION[x.accion] || x.accion, Detalle: detalleAccion(x) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(hojaReg.length ? hojaReg : [{ Resultado: 'Sin registros' }]), 'REGISTROS');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(hojaTrab.length ? hojaTrab : [{ Resultado: 'Sin cuentas' }]), 'TRABAJADORES');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(hojaAud.length ? hojaAud : [{ Resultado: 'Sin acciones' }]), 'ACCIONES ADMIN');
    XLSX.writeFile(wb, `RESPALDO HORAS Y BONOS ${hoy} (cierre ${E.info.cerrado_hasta}).xlsx`);
    return registros.length;
  }
  function vCuenta(cont) {
    cont.appendChild(el('div', { class: 'tarjeta angosta' }, el('h2', { text: 'Mi cuenta: ' + E.info.usuario }),
      E.info.freno_ip === false ? el('div', { class: 'error', text: 'Aviso: el servidor no está entregando la dirección de quien se conecta, así que el freno de intentos por conexión no está activo para el ingreso de administrador. Usa una clave larga y difícil de adivinar.' }) : null,
      formularioClave(null, null)));
    const errR = errorCaja();
    const bR = el('button', { class: 'btn', type: 'button', text: 'Descargar respaldo en Excel', onclick: () => conBoton(bR, errR, async () => {
      const n = await descargarRespaldo((i, t) => { bR.textContent = 'Descargando… ' + i + ' de ' + t; });
      aviso('Respaldo descargado: ' + n + ' días anotados.');
    }) });
    cont.appendChild(el('div', { class: 'tarjeta angosta' }, el('h2', { text: 'Respaldo' }),
      el('p', { class: 'nota', text: 'Baja a un Excel todo lo anotado en los últimos 400 días, la lista de cuentas y el registro de acciones. Conviene descargarlo cada vez que cierres un período y guardarlo en OneDrive: es tu copia si la base de datos en la nube se pierde o se pausa.' }),
      el('div', { class: 'fila-btn' }, bR), errR));
    if (HB_API.modo === 'demo') {
      const bD = el('button', { class: 'btn peligro', type: 'button', text: 'Borrar todos los datos de la demo', onclick: () => conBoton(bD, null, async () => {
        if (!confirm('¿Borrar cuentas, registros y claves de la demo?')) return;
        await HB_API.llamar('demo_borrar_todo', {}); sessionStorage.removeItem(LLAVE_TOKEN); sessionStorage.removeItem('hb_token_trab'); location.reload();
      }) });
      cont.appendChild(el('div', { class: 'tarjeta angosta' }, el('h2', { text: 'Datos de la demo' }),
        el('p', { class: 'nota', text: 'Todo lo de la demo vive solo en este navegador. Puedes borrarlo para partir de cero.' }), bD));
    }
  }

  if (E.token) principal(); else login('');
})();
