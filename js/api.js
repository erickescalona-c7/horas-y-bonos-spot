// Conexión con los datos. Misma interfaz en los dos modos:
//   HB_API.llamar('hb_login', {p_rut, p_pin})  → objeto
// - modo 'supabase': llama a las funciones hb_* de Supabase (01_esquema.sql).
// - modo 'demo': imita esas mismas funciones guardando en este navegador.
// Los errores llegan como Error con .codigo:
//   HB_SESION (sesión vencida) · HB_CAMBIAR (debe cambiar la clave inicial)
//   HB_RED (sin señal o sin respuesta) · HB_SERVIDOR · HB_CONFIG
(function () {
  'use strict';
  const VERSION_ESQUEMA = 2;        // debe calzar con privado.version() de 01_esquema.sql
  const ESPERA_MS = 20000;          // tiempo máximo por llamada
  const CFG = window.HB_CONFIG || null;

  const nulo = (v, otro) => (v === null || v === undefined ? otro : v); // sin «??»: los celulares antiguos no lo entienden
  function errorHB(mensaje, codigo) { const e = new Error(mensaje); e.codigo = codigo || ''; return e; }

  // ------------------------------------------------------------------
  // Modo: se falla "cerrado". Si config.js falta o está mal escrito, la
  // página avisa en vez de caer calladamente al modo demo.
  // ------------------------------------------------------------------
  const esLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  let modo = 'error', motivo = '';
  if (!CFG || typeof CFG !== 'object') {
    motivo = 'No se cargó config.js. Revisa que el archivo esté publicado junto a la página.';
  } else {
    const m = String(CFG.modo || '').trim().toLowerCase();
    if (m === 'supabase') {
      const url = String(CFG.supabaseUrl || '').trim().replace(/\/+$/, '');
      const clave = String(CFG.supabaseClavePublica || '').trim();
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) motivo = 'En config.js, supabaseUrl debe ser del tipo https://xxxxxxxx.supabase.co';
      else if (!clave) motivo = 'En config.js falta supabaseClavePublica.';
      else if (/service_role|^sb_secret_/i.test(clave) || claveEsSecreta(clave)) motivo = 'En config.js pusiste la clave SECRETA de Supabase. Cámbiala ya por la clave pública (anon / publishable) y genera una secreta nueva en Supabase.';
      else modo = 'supabase';
    } else if (m === 'demo') {
      if (esLocal || CFG.permitirDemoPublica === true) modo = 'demo';
      else motivo = 'La página está publicada en modo demo. En config.js cambia modo a \'supabase\' y completa los datos de conexión.';
    } else {
      motivo = 'En config.js, modo debe ser \'demo\' o \'supabase\' (dice: «' + String(CFG.modo) + '»).';
    }
  }
  // Una clave JWT antigua de Supabase lleva el rol dentro: se rechaza la service_role.
  function claveEsSecreta(clave) {
    try {
      const p = clave.split('.');
      if (p.length !== 3) return false;
      const cuerpo = JSON.parse(atob(p[1].replace(/-/g, '+').replace(/_/g, '/')));
      return cuerpo && cuerpo.role === 'service_role';
    } catch (e) { return false; }
  }

  // ------------------------------------------------------------------
  // Supabase (datos reales)
  // ------------------------------------------------------------------
  async function llamarSupabase(fn, args) {
    const url = String(CFG.supabaseUrl).trim().replace(/\/+$/, '');
    const clave = String(CFG.supabaseClavePublica).trim();
    const headers = { 'Content-Type': 'application/json', apikey: clave };
    if (clave.startsWith('eyJ')) headers.Authorization = 'Bearer ' + clave; // clave anon antigua (JWT)
    const control = new AbortController();
    const reloj = setTimeout(() => control.abort(), ESPERA_MS);
    let r, texto = '';
    try {
      r = await fetch(`${url}/rest/v1/rpc/${encodeURIComponent(fn)}`, {
        method: 'POST', headers, body: JSON.stringify(args || {}), signal: control.signal, cache: 'no-store'
      });
      texto = await r.text();
    } catch (e) {
      throw errorHB(control.signal.aborted
        ? 'El servidor no respondió a tiempo (mala señal). No se perdió lo que escribiste: inténtalo de nuevo.'
        : 'Sin conexión con el servidor. Revisa tu señal e inténtalo de nuevo.', 'HB_RED');
    } finally {
      clearTimeout(reloj);
    }
    let datos = null, esJson = true;
    if (texto) { try { datos = JSON.parse(texto); } catch (e) { esJson = false; } }
    if (!r.ok) {
      const cod = datos && typeof datos === 'object' ? String(datos.code || '') : '';
      // raise exception de nuestras funciones: mensaje en español, listo para mostrar
      if (cod === 'P0001' && datos.message) throw errorHB(String(datos.message), String(datos.hint || ''));
      if (cod === 'PGRST202' || r.status === 404) throw errorHB('La base de datos no tiene instalada la función «' + fn + '». Hay que correr de nuevo 01_esquema.sql en Supabase.', 'HB_SERVIDOR');
      if (r.status === 401 || r.status === 403) throw errorHB('Supabase rechazó la conexión: revisa la clave pública en config.js.', 'HB_CONFIG');
      if (cod === '57014') throw errorHB('El servidor tardó demasiado. Inténtalo de nuevo.', 'HB_RED');
      if (r.status >= 500 || r.status === 429) throw errorHB('El servidor está con problemas (' + r.status + '). Espera un momento e inténtalo de nuevo.', 'HB_RED');
      throw errorHB('El servidor no aceptó la operación (' + r.status + (cod ? ' · ' + cod : '') + '). Si se repite, avísale al administrador.', 'HB_SERVIDOR');
    }
    if (!esJson || datos === null || datos === undefined) throw errorHB('El servidor respondió algo inesperado. Inténtalo de nuevo.', 'HB_SERVIDOR');
    return datos;
  }

  // ------------------------------------------------------------------
  // Demo (todo en localStorage de este navegador)
  // ------------------------------------------------------------------
  const LLAVE = 'hb_demo_v2';
  const ADMIN_DEMO = { usuario: 'admin', clave: 'demo-admin-2026' };
  const GENERICO = 'RUT o clave incorrectos. Tras 5 intentos fallidos la cuenta se bloquea por un rato: si es tu caso, espera o pide una clave nueva a tu administrador.';

  function leer() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(LLAVE) || 'null'); } catch (e) { d = null; }
    if (!d || typeof d !== 'object') d = {};
    d.trabajadores = d.trabajadores || {};
    d.admins = d.admins || {};
    d.sesiones = d.sesiones || {};
    d.registros = d.registros || {};
    d.historial = d.historial || [];
    d.auditoria = d.auditoria || [];
    d.config = d.config || { cerrado_hasta: '2000-01-01' };
    return d;
  }
  function guardar(d) {
    try { localStorage.setItem(LLAVE, JSON.stringify(d)); }
    catch (e) { throw errorHB('Este navegador no deja guardar los datos de la demo (sin espacio o en modo privado).', 'HB_SERVIDOR'); }
  }

  async function sha256(txt) {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
    return Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, '0')).join('');
  }
  function aleatorioHex(n) {
    const a = new Uint8Array(n); crypto.getRandomValues(a);
    return Array.from(a).map(x => x.toString(16).padStart(2, '0')).join('');
  }
  function pinTrivial(p) {
    return /^(\d)\1{5}$/.test(p) || ['123456', '654321', '012345', '543210', '123123', '121212', '112233'].includes(p);
  }
  function pinAleatorio() {
    for (;;) {
      const a = new Uint32Array(1); crypto.getRandomValues(a);
      const p = String(a[0] % 1000000).padStart(6, '0');
      if (!pinTrivial(p)) return p;
    }
  }
  async function hashClave(clave, sal) { sal = sal || aleatorioHex(8); return sal + '$' + await sha256(sal + '|' + clave); }
  async function claveOk(clave, guardado) { if (!guardado) return false; const sal = guardado.split('$')[0]; return (await hashClave(clave, sal)) === guardado; }
  const ahora = () => Date.now();
  const iso = () => new Date().toISOString();
  const err = (m, codigo) => { throw errorHB(m, codigo); };
  const esperaBloqueo = n => (n < 10 ? 15 : n < 15 ? 60 : n < 20 ? 240 : 1440) * 60000;
  const limpio = (v, max) => String(nulo(v, '')).replace(/\s+/g, ' ').trim().slice(0, max);

  async function rutDeSesion(d, token, inicial) {
    const s = d.sesiones[await sha256(token || '')];
    const t = s && s.rut && d.trabajadores[s.rut];
    if (!s || !s.rut || s.expira < ahora() || !t || !t.activo) err('Tu sesión venció. Vuelve a entrar con tu RUT y clave.', 'HB_SESION');
    if (t.debe_cambiar && !inicial) err('Primero debes cambiar la clave que te entregaron por una propia.', 'HB_CAMBIAR');
    return s.rut;
  }
  async function adminDeSesion(d, token, inicial) {
    const s = d.sesiones[await sha256(token || '')];
    const a = s && s.admin && d.admins[s.admin];
    if (!s || !s.admin || s.expira < ahora() || !a) err('Tu sesión de administrador venció. Vuelve a entrar.', 'HB_SESION');
    if (a.debe_cambiar && !inicial) err('Primero debes cambiar la clave de administrador por una definitiva.', 'HB_CAMBIAR');
    return s.admin;
  }
  function auditar(d, admin, accion, detalle) { d.auditoria.push({ cuando: iso(), admin, accion, detalle: detalle || null }); }
  function recortarSesiones(d, campo, valor) {
    const mias = Object.entries(d.sesiones).filter(([, s]) => s[campo] === valor).sort((a, b) => b[1].expira - a[1].expira);
    mias.slice(4).forEach(([h]) => { delete d.sesiones[h]; });
  }
  function numDemo(datos, k, max) {
    const t = String(nulo(datos[k], '')).trim();
    if (!t) return 0;
    const v = Number(t.replace(',', '.'));
    if (!isFinite(v)) err(`Valor no válido en "${k}": ${t.slice(0, 30)}`);
    if (v < 0 || v > max) err(`El valor de "${k}" debe estar entre 0 y ${max}.`);
    return Math.round(v * 10) / 10;
  }
  function enteroDemo(datos, k, max) {
    const v = numDemo(datos, k, max);
    if (v !== Math.trunc(v)) err(`El valor de "${k}" debe ser un número entero.`);
    return v;
  }
  const CAMPOS = ['faena', 'h_trab', 'h_extra', 'h_emerg', 'h_conduc', 'turno_noche', 'altura', 'disponibilidad', 'emergencia', 'festivo', 'obs'];
  function filaJson(r) {
    const o = { fecha: r.fecha };
    CAMPOS.forEach(k => { o[k] = nulo(r[k], null); });
    o.actualizado = nulo(r.actualizado, null);
    return o;
  }
  function rangoOk(desde, hasta) {
    if (!desde || !hasta || hasta < desde || HB.diasEntre(desde, hasta).length > 101) err('Rango de fechas no válido (máximo 100 días).');
  }
  const fechaOk = f => typeof f === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f) && HB.sumarDias(f, 0) === f;

  const DEMO = {
    async hb_ping() { return { ok: true, version: VERSION_ESQUEMA, hoy: HB.hoyChile() }; },

    async hb_login({ p_rut, p_pin }) {
      const d = leer(); const rut = HB.normalizarRut(p_rut); const t = d.trabajadores[rut];
      if (!t || !t.activo || !t.pin_hash) return { ok: false, error: GENERICO };
      if (t.bloqueado_hasta && t.bloqueado_hasta > ahora()) return { ok: false, error: GENERICO };
      if (!(await claveOk(String(p_pin || ''), t.pin_hash))) {
        t.fallos = (t.fallos || 0) + 1;
        t.bloqueado_hasta = t.fallos % 5 === 0 ? ahora() + esperaBloqueo(t.fallos) : null;
        guardar(d); return { ok: false, error: GENERICO };
      }
      t.fallos = 0; t.bloqueado_hasta = null; t.ultimo_acceso = iso();
      for (const [h, s] of Object.entries(d.sesiones)) if (s.expira < ahora()) delete d.sesiones[h];
      recortarSesiones(d, 'rut', rut);
      const tok = aleatorioHex(32);
      d.sesiones[await sha256(tok)] = { rut, expira: ahora() + 12 * 3600000 };
      guardar(d);
      return { ok: true, token: tok, nombre: t.nombre, debe_cambiar: t.debe_cambiar };
    },
    async hb_salir({ p_token }) { const d = leer(); delete d.sesiones[await sha256(p_token || '')]; guardar(d); return { ok: true }; },
    async hb_cambiar_pin({ p_token, p_actual, p_nuevo }) {
      const d = leer(); const rut = await rutDeSesion(d, p_token, true); const t = d.trabajadores[rut];
      if (!/^\d{6}$/.test(p_nuevo || '')) err('La nueva clave debe tener exactamente 6 números.');
      if (pinTrivial(p_nuevo)) err('Esa clave es muy fácil de adivinar. Elige otra.');
      if (!(await claveOk(String(p_actual || ''), t.pin_hash))) {
        t.fallos = (t.fallos || 0) + 1;
        if (t.fallos % 5 === 0) {
          t.bloqueado_hasta = ahora() + esperaBloqueo(t.fallos);
          for (const [h, s] of Object.entries(d.sesiones)) if (s.rut === rut) delete d.sesiones[h];
          guardar(d);
          return { ok: false, cerrada: true, error: 'Demasiados intentos con la clave actual. Se cerró la sesión y la cuenta quedó bloqueada por un rato.' };
        }
        guardar(d); return { ok: false, error: 'La clave actual no es correcta.' };
      }
      if (p_nuevo === p_actual) err('La nueva clave debe ser distinta de la actual.');
      t.pin_hash = await hashClave(p_nuevo); t.debe_cambiar = false; t.fallos = 0;
      const mio = await sha256(p_token);
      for (const [h, s] of Object.entries(d.sesiones)) if (s.rut === rut && h !== mio) delete d.sesiones[h];
      guardar(d); return { ok: true };
    },
    async hb_mi_info({ p_token }) {
      const d = leer(); const rut = await rutDeSesion(d, p_token, true); const t = d.trabajadores[rut];
      return { rut, nombre: t.nombre, cargo: t.cargo, debe_cambiar: t.debe_cambiar, cerrado_hasta: d.config.cerrado_hasta, hoy: HB.hoyChile(), version: VERSION_ESQUEMA };
    },
    async hb_mis_registros({ p_token, p_desde, p_hasta }) {
      const d = leer(); const rut = await rutDeSesion(d, p_token); rangoOk(p_desde, p_hasta);
      return Object.values(d.registros).filter(r => r.rut === rut && r.fecha >= p_desde && r.fecha <= p_hasta)
        .sort((a, b) => a.fecha.localeCompare(b.fecha)).map(filaJson);
    },
    async hb_guardar_registro({ p_token, p_fecha, p_datos }) {
      const d = leer(); const rut = await rutDeSesion(d, p_token); const hoy = HB.hoyChile();
      if (!p_fecha) err('Falta la fecha.');
      if (!fechaOk(p_fecha)) err('Fecha no válida.');
      if (p_fecha > hoy) err('No puedes anotar días futuros.');
      if (p_fecha <= d.config.cerrado_hasta) err('Ese día ya está cerrado (período pagado). Si hay un error, avísale a tu administrador.');
      if (p_fecha < HB.sumarDias(hoy, -70)) err('Esa fecha es demasiado antigua.');
      if (!p_datos || typeof p_datos !== 'object' || Array.isArray(p_datos)) err('Datos no válidos.');
      const datos = p_datos;
      const faena = String(nulo(datos.faena, '')).replace(/\s+/g, ' ').trim().toUpperCase() || null;
      if (faena && (faena.length > 20 || !/^[A-Z0-9ÁÉÍÓÚÑ .,/_-]+$/.test(faena))) err('Código de faena no válido.');
      const n = {
        rut, fecha: p_fecha, faena,
        h_trab: numDemo(datos, 'h_trab', 24), h_extra: numDemo(datos, 'h_extra', 24),
        h_emerg: numDemo(datos, 'h_emerg', 24), h_conduc: numDemo(datos, 'h_conduc', 24),
        turno_noche: enteroDemo(datos, 'turno_noche', 1), altura: enteroDemo(datos, 'altura', 1),
        disponibilidad: enteroDemo(datos, 'disponibilidad', 3), emergencia: enteroDemo(datos, 'emergencia', 5),
        festivo: enteroDemo(datos, 'festivo', 1),
        obs: String(nulo(datos.obs, '')).trim().slice(0, 300) || null
      };
      if (n.h_trab + n.h_extra > 24) err('Horas trabajadas más horas extra no pueden pasar de 24.');
      const llave = rut + '|' + p_fecha; const antes = d.registros[llave];
      if (antes && CAMPOS.every(k => nulo(antes[k], null) === nulo(n[k], null))) return filaJson(antes);
      if (d.historial.filter(h => h.rut === rut && h.fecha === p_fecha).length >= 60) err('Ese día ya tiene demasiadas correcciones. Avísale a tu administrador.');
      n.creado = antes ? antes.creado : iso();
      n.actualizado = iso();
      d.registros[llave] = n;
      d.historial.push({ cuando: n.actualizado, rut, fecha: p_fecha, accion: 'GUARDAR', antes: antes ? filaJson(antes) : null, despues: filaJson(n) });
      guardar(d); return filaJson(n);
    },
    async hb_borrar_registro({ p_token, p_fecha }) {
      const d = leer(); const rut = await rutDeSesion(d, p_token);
      if (!p_fecha) err('Falta la fecha.');
      if (p_fecha <= d.config.cerrado_hasta) err('Ese día ya está cerrado (período pagado).');
      if (p_fecha < HB.sumarDias(HB.hoyChile(), -70)) err('Esa fecha es demasiado antigua.');
      const llave = rut + '|' + p_fecha; const antes = d.registros[llave];
      if (antes) { delete d.registros[llave]; d.historial.push({ cuando: iso(), rut, fecha: p_fecha, accion: 'BORRAR', antes: filaJson(antes), despues: null }); }
      guardar(d); return { ok: true };
    },

    async hb_admin_login({ p_usuario, p_clave }) {
      const d = leer();
      if (!d.admins[ADMIN_DEMO.usuario]) { d.admins[ADMIN_DEMO.usuario] = { clave_hash: await hashClave(ADMIN_DEMO.clave), debe_cambiar: false, fallos: 0 }; guardar(d); }
      const u = String(p_usuario || '').trim().toLowerCase(); const a = d.admins[u];
      if (!a || !(await claveOk(String(p_clave || ''), a.clave_hash))) {
        if (a) { a.fallos = (a.fallos || 0) + 1; guardar(d); }
        return { ok: false, error: 'Usuario o clave incorrectos.' };
      }
      a.fallos = 0; a.ultimo_acceso = iso();
      for (const [h, s] of Object.entries(d.sesiones)) if (s.expira < ahora()) delete d.sesiones[h];
      recortarSesiones(d, 'admin', u);
      const tok = aleatorioHex(32); d.sesiones[await sha256(tok)] = { admin: u, expira: ahora() + 8 * 3600000 };
      guardar(d); return { ok: true, token: tok, usuario: u, debe_cambiar: !!a.debe_cambiar };
    },
    async hb_admin_cambiar_clave({ p_token, p_actual, p_nueva }) {
      const d = leer(); const u = await adminDeSesion(d, p_token, true); const a = d.admins[u];
      const nueva = String(p_nueva || '');
      if (nueva.length < 10) err('La clave de administrador debe tener al menos 10 caracteres.');
      if (nueva.length > 200) err('La clave es demasiado larga.');
      if (nueva.toLowerCase() === u) err('La clave no puede ser igual al usuario.');
      if (!(await claveOk(String(p_actual || ''), a.clave_hash))) {
        a.fallos = (a.fallos || 0) + 1;
        if (a.fallos % 5 === 0) {
          for (const [h, s] of Object.entries(d.sesiones)) if (s.admin === u) delete d.sesiones[h];
          guardar(d); return { ok: false, cerrada: true, error: 'Demasiados intentos con la clave actual. Se cerró la sesión: vuelve a entrar.' };
        }
        guardar(d); return { ok: false, error: 'La clave actual no es correcta.' };
      }
      if (nueva === p_actual) err('La nueva clave debe ser distinta de la actual.');
      a.clave_hash = await hashClave(nueva); a.debe_cambiar = false; a.fallos = 0;
      const mio = await sha256(p_token);
      for (const [h, s] of Object.entries(d.sesiones)) if (s.admin === u && h !== mio) delete d.sesiones[h];
      auditar(d, u, 'CAMBIO_CLAVE_ADMIN', null);
      guardar(d); return { ok: true };
    },
    async hb_admin_info({ p_token }) {
      const d = leer(); const u = await adminDeSesion(d, p_token, true);
      return { usuario: u, cerrado_hasta: d.config.cerrado_hasta, hoy: HB.hoyChile(), debe_cambiar: !!d.admins[u].debe_cambiar, freno_ip: true, version: VERSION_ESQUEMA };
    },
    async hb_admin_trabajadores({ p_token }) {
      const d = leer(); await adminDeSesion(d, p_token);
      const regs = Object.values(d.registros);
      return Object.entries(d.trabajadores).map(([rut, t]) => {
        const mios = regs.filter(r => r.rut === rut);
        const bloq = !!(t.bloqueado_hasta && t.bloqueado_hasta > ahora());
        return {
          rut, nombre: t.nombre, cargo: t.cargo, activo: t.activo, debe_cambiar: t.debe_cambiar,
          bloqueado: bloq, bloqueado_hasta: bloq ? new Date(t.bloqueado_hasta).toISOString() : null, fallos: t.fallos || 0,
          ultimo_acceso: t.ultimo_acceso || null,
          n_registros: mios.length, ultimo_registro: mios.map(r => r.actualizado).sort().pop() || null
        };
      }).sort((a, b) => a.nombre.localeCompare(b.nombre) || a.rut.localeCompare(b.rut));
    },
    async hb_admin_importar({ p_token, p_lista }) {
      const d = leer(); const u = await adminDeSesion(d, p_token);
      if (!Array.isArray(p_lista) || p_lista.length > 50) err('Lista no válida (máximo 50 personas por llamada).');
      const nuevos = [], rechazados = []; let actualizados = 0;
      for (const e of p_lista) {
        if (!e || typeof e !== 'object' || Array.isArray(e)) { rechazados.push(e); continue; }
        const rut = HB.normalizarRut(e.rut); const nombre = limpio(e.nombre, 120);
        if (!HB.rutValido(rut) || !nombre) { rechazados.push(e); continue; }
        const cargo = limpio(e.cargo, 120) || null;
        if (d.trabajadores[rut]) { d.trabajadores[rut].nombre = nombre; if (cargo) d.trabajadores[rut].cargo = cargo; actualizados++; }
        else {
          const pin = pinAleatorio();
          d.trabajadores[rut] = { nombre, cargo, activo: true, pin_hash: await hashClave(pin), debe_cambiar: true, fallos: 0 };
          nuevos.push({ rut, nombre, pin });
        }
      }
      auditar(d, u, 'IMPORTAR', { nuevos: nuevos.length, actualizados, rechazados: rechazados.length });
      guardar(d); return { nuevos, actualizados, rechazados };
    },
    async hb_admin_reset_pin({ p_token, p_rut }) {
      const d = leer(); const u = await adminDeSesion(d, p_token);
      const rut = HB.normalizarRut(p_rut); const t = d.trabajadores[rut]; if (!t) err('No existe ese trabajador.');
      const pin = pinAleatorio();
      Object.assign(t, { pin_hash: await hashClave(pin), debe_cambiar: true, fallos: 0, bloqueado_hasta: null });
      for (const [h, s] of Object.entries(d.sesiones)) if (s.rut === rut) delete d.sesiones[h];
      auditar(d, u, 'NUEVA_CLAVE', { rut });
      guardar(d); return { rut, nombre: t.nombre, pin };
    },
    async hb_admin_set_activo({ p_token, p_rut, p_activo }) {
      const d = leer(); const u = await adminDeSesion(d, p_token);
      const rut = HB.normalizarRut(p_rut); const t = d.trabajadores[rut]; if (!t) err('No existe ese trabajador.');
      t.activo = !!p_activo;
      if (!t.activo) for (const [h, s] of Object.entries(d.sesiones)) if (s.rut === rut) delete d.sesiones[h];
      auditar(d, u, t.activo ? 'ACTIVAR' : 'DESACTIVAR', { rut });
      guardar(d); return { ok: true };
    },
    async hb_admin_registros({ p_token, p_desde, p_hasta }) {
      const d = leer(); await adminDeSesion(d, p_token); rangoOk(p_desde, p_hasta);
      return Object.values(d.registros).filter(r => r.fecha >= p_desde && r.fecha <= p_hasta)
        .sort((a, b) => a.rut.localeCompare(b.rut) || a.fecha.localeCompare(b.fecha))
        .map(r => Object.assign(filaJson(r), {
          rut: r.rut, creado: r.creado, n_cambios: d.historial.filter(h => h.rut === r.rut && h.fecha === r.fecha).length
        }));
    },
    async hb_admin_historial({ p_token, p_rut, p_fecha }) {
      const d = leer(); await adminDeSesion(d, p_token); const rut = HB.normalizarRut(p_rut);
      return d.historial.filter(h => h.rut === rut && h.fecha === p_fecha).map(h => ({ cuando: h.cuando, accion: h.accion, antes: h.antes, despues: h.despues }));
    },
    async hb_admin_cierre({ p_token, p_fecha }) {
      const d = leer(); const u = await adminDeSesion(d, p_token);
      if (p_fecha !== null && p_fecha !== undefined && p_fecha !== '') {
        if (!fechaOk(p_fecha) || p_fecha < '2000-01-01') err('Fecha de cierre no válida.');
        if (p_fecha > HB.hoyChile()) err('No se puede cerrar una fecha futura.');
        const antes = d.config.cerrado_hasta;
        if (p_fecha !== antes) {
          d.config.cerrado_hasta = p_fecha;
          auditar(d, u, p_fecha < antes ? 'REAPERTURA' : 'CIERRE', { antes, despues: p_fecha });
          guardar(d);
        }
      }
      return { cerrado_hasta: d.config.cerrado_hasta };
    },
    async hb_admin_auditoria({ p_token }) {
      const d = leer(); await adminDeSesion(d, p_token);
      return d.auditoria.slice(-200).reverse();
    },

    // Solo demo: simula que los trabajadores anotaron sus días copiando el
    // Daily con algunas diferencias, para ver cómo se ve la comparación.
    async demo_simular({ p_token, p_daily, p_hasta }) {
      const d = leer(); await adminDeSesion(d, p_token);
      let n = 0, semilla = 7;
      const azar = () => { semilla = (semilla * 9301 + 49297) % 233280; return semilla / 233280; };
      for (const p of p_daily.personas) {
        if (!d.trabajadores[p.rut]) continue;
        const anota = azar();
        if (anota < 0.12) continue; // ~1 de cada 8 no anota nada
        for (const [fecha, v] of Object.entries(p.dias)) {
          if (fecha > p_hasta) continue;
          if (azar() < 0.06) continue; // olvida algunos días
          const r = { rut: p.rut, fecha, faena: v.faena || null };
          HB.NUMERICOS.forEach(c => { r[c.k] = v[c.k] || 0; });
          const x = azar();
          if (x < 0.05) r.h_extra = Math.min(24 - (r.h_trab || 0), (r.h_extra || 0) + 2);
          else if (x < 0.08 && r.h_extra) r.h_extra = Math.max(0, r.h_extra - 1);
          else if (x < 0.10) r.altura = 1;
          else if (x < 0.12) r.turno_noche = r.turno_noche ? 0 : 1;
          else if (x < 0.13 && r.faena) r.faena = 'MLP';
          if (!r.faena && !HB.NUMERICOS.some(c => r[c.k])) continue;
          r.obs = null; r.creado = r.actualizado = iso();
          d.registros[p.rut + '|' + fecha] = r; n++;
        }
      }
      guardar(d); return { registros: n };
    },
    async demo_borrar_todo() { localStorage.removeItem(LLAVE); return { ok: true }; }
  };

  async function llamar(fn, args) {
    if (modo === 'error') throw errorHB(motivo, 'HB_CONFIG');
    if (modo === 'supabase') return llamarSupabase(fn, args);
    const f = Object.prototype.hasOwnProperty.call(DEMO, fn) ? DEMO[fn] : null;
    if (!f) throw errorHB('Función desconocida: ' + fn, 'HB_SERVIDOR');
    return f(args || {});
  }

  window.HB_API = { llamar, modo, motivo, ADMIN_DEMO, VERSION_ESQUEMA };
})();
