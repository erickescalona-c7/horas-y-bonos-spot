// App del trabajador: entra con RUT + clave, anota sus días y ve sus totales.
(function () {
  'use strict';
  const { el, limpiar, aviso } = HB;
  const app = document.getElementById('app');
  const barraDer = document.getElementById('barra-der');
  const LLAVE_TOKEN = 'hb_token_trab';
  const LLAVE_BORRADOR = 'hb_borrador_trab';
  const PERIODOS_VISIBLES = 13; // el actual y los 12 anteriores
  const DIAS_ATRAS = 70; // igual que el servidor: no se anota ni corrige más atrás

  if (HB_API.modo === 'error') { HB.pantallaError(app, 'La página no está configurada', HB_API.motivo); return; }

  const estado = {
    token: sessionStorage.getItem(LLAVE_TOKEN), info: null, infoCuando: 0,
    periodo: null, registros: new Map(), seq: 0,
    vista: '',      // 'lista' solo cuando lo que hay en pantalla es la lista de días
    editor: null,   // { fecha, leer(), sucio() } mientras hay un día abierto
    borrador: null  // { rut, fecha, datos }: lo que se estaba anotando cuando venció la sesión
  };
  // El borrador también se guarda en la pestaña (sessionStorage): sobrevive a una recarga.
  function ponerBorrador(b) {
    estado.borrador = b;
    try { if (b) sessionStorage.setItem(LLAVE_BORRADOR, JSON.stringify(b)); else sessionStorage.removeItem(LLAVE_BORRADOR); } catch (e) { /* sin espacio: queda en memoria */ }
  }
  try {
    const b = JSON.parse(sessionStorage.getItem(LLAVE_BORRADOR) || 'null');
    if (b && typeof b.rut === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.fecha) && b.datos && typeof b.datos === 'object') estado.borrador = b;
  } catch (e) { /* borrador ilegible: se ignora */ }

  // Llama al servidor con el token. Sesión vencida → vuelve al ingreso.
  async function api(fn, args) {
    try {
      return await HB_API.llamar(fn, Object.assign({ p_token: estado.token }, args || {}));
    } catch (e) {
      if (e.codigo === 'HB_SESION') salir(true);
      throw e;
    }
  }
  const sigueDentro = e => !!estado.token && e.codigo !== 'HB_SESION';

  function salir(vencida, mensaje) {
    if (estado.token && !vencida) HB_API.llamar('hb_salir', { p_token: estado.token }).catch(() => {});
    sessionStorage.removeItem(LLAVE_TOKEN);
    // Si la sesión venció con un día abierto y a medio escribir, se rescata antes de cerrarlo.
    const ed = estado.editor;
    if (vencida && ed && estado.info && ed.sucio()) ponerBorrador({ rut: estado.info.rut, fecha: ed.fecha, datos: ed.leer() });
    estado.token = null; estado.info = null; estado.periodo = null; estado.registros = new Map(); estado.seq++;
    if (!vencida) ponerBorrador(null);
    HB.cerrarVelos(); app.classList.remove('cargando');
    let msg = mensaje || (vencida ? 'Tu sesión venció. Vuelve a entrar.' : '');
    if (vencida && estado.borrador) msg += ' Lo que estabas anotando del ' + HB.fechaCorta(estado.borrador.fecha) + ' no se perdió: aparecerá al entrar.';
    pantallaLogin(msg);
  }

  function barra() {
    limpiar(barraDer);
    if (HB_API.modo === 'demo') barraDer.appendChild(el('span', { class: 'etq-demo', text: 'DEMO' }));
    if (estado.token) barraDer.appendChild(el('button', { class: 'btn claro chico', type: 'button', text: 'Salir', onclick: () => salir(false) }));
  }
  const mostrar = (caja, msg) => { caja.textContent = msg; caja.classList.remove('oculto'); };

  // ---------------- Instalar en el celular ----------------
  // Android (Chrome, Edge, Samsung) avisa con este evento cuando la página se puede instalar:
  // se guarda para abrir la instalación al tocar el botón. iPhone no lo tiene: ahí se muestran los pasos.
  let instalador = null, instalando = false, instalada = false;
  const enApp = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const quitarInstalar = () => document.querySelectorAll('.instalar').forEach(n => n.remove());
  window.addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); instalador = ev; });
  window.addEventListener('appinstalled', () => {
    instalador = null; instalada = true; quitarInstalar();
    if (estado.vista === 'ingreso') HB.cerrarVelos(); // los pasos ya no hacen falta
    if (equipo() !== 'computador') aviso('Listo. Busca «Horas y bonos» en la pantalla principal de tu celular.');
  });
  function equipo() {
    const ua = navigator.userAgent;
    // El iPad se presenta como Mac; se reconoce porque tiene pantalla táctil.
    if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iphone';
    return /Android/.test(ua) ? 'android' : 'computador';
  }
  async function instalar() {
    if (instalando) return; // la ventana del navegador ya está abierta
    const ev = instalador;
    // En un computador el navegador instalaría la app ahí mismo: se muestra cómo hacerlo en el celular.
    if (!ev || equipo() === 'computador') return pasosInstalar();
    instalador = null; instalando = true; // cada aviso del navegador sirve una sola vez
    try { await ev.prompt(); } catch (e) { pasosInstalar(); } finally { instalando = false; }
  }
  const ICONO_COMPARTIR = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#24395E" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M8 7l4-4 4 4M7 10H5v11h14V10h-2"/></svg>');
  function pasosInstalar() {
    const b = t => el('b', { text: t });
    const paso = (...c) => el('li', {}, el('span', {}, ...c));
    const cual = equipo();
    let pasos, nota;
    if (cual === 'iphone') {
      pasos = [
        paso('Toca ', b('Compartir'), ' ', el('img', { class: 'icono', src: ICONO_COMPARTIR, alt: '(cuadrado con flecha hacia arriba)' }), '. Si no lo ves, toca primero los tres puntos ', b('···'), '.'),
        paso('Baja por la lista y toca ', b('Agregar a inicio'), '.'),
        paso('Toca ', b('Agregar'), '.')];
      nota = '¿No aparece «Agregar a inicio»? Abre este link en Safari.';
    } else if (cual === 'android') {
      pasos = [
        paso('Toca el menú del navegador: los tres puntos ', b('⋮'), ' o las tres rayas ', b('☰'), '.'),
        paso('Toca ', b('Instalar app'), ' o ', b('Agregar a pantalla principal'), '.'),
        paso('Confirma con ', b('Instalar'), ' o ', b('Agregar'), '.')];
      nota = '¿No aparece esa opción? Abre este link en Chrome. Si ya la instalaste, búscala como «Horas y bonos».';
    } else {
      pasos = [
        paso('Abre este link en tu celular: ', b(location.origin + location.pathname)),
        paso('Toca ', b('Instalar en el celular'), '.')];
      nota = 'Ahora estás en un computador.';
    }
    const cerrar = el('button', { class: 'btn ancho', type: 'button', text: 'Entendido', onclick: () => modal.cerrar(true) });
    const modal = HB.abrirVelo(el('div', { class: 'hoja' },
      el('h2', { text: 'Instalar en el celular' }),
      el('ol', { class: 'pasos' }, ...pasos),
      el('p', { class: 'nota', text: nota }),
      el('div', { class: 'fila-btn' }, cerrar)), { titulo: 'Instalar en el celular' });
    cerrar.focus();
  }

  // ---------------- Login ----------------
  function pantallaLogin(mensaje) {
    barra(); estado.vista = 'ingreso';
    document.getElementById('subtitulo').textContent = 'Personal SPOT';
    const rut = el('input', { type: 'text', id: 'rut', autocomplete: 'username', inputmode: 'text', placeholder: '12.345.678-9', maxlength: 14, autocapitalize: 'characters', spellcheck: 'false' });
    const pin = el('input', { type: 'password', id: 'pin', autocomplete: 'current-password', inputmode: 'numeric', maxlength: 6, placeholder: '••••••' });
    const error = el('div', { class: 'error' + (mensaje ? '' : ' oculto'), text: mensaje || '', role: 'alert' });
    const boton = el('button', { class: 'btn ancho', type: 'submit', text: 'Entrar' });
    rut.addEventListener('blur', () => { if (rut.value) rut.value = HB.formatearRut(rut.value); });
    const form = el('form', { class: 'tarjeta login', novalidate: true },
      el('img', { class: 'logo-grande', src: 'assets/logo-app.png?v=12', alt: '' }),
      el('h1', { text: 'Mis horas y bonos' }),
      el('p', { class: 'sub', text: 'Anota cada día tus horas y bonos.' }),
      el('div', { class: 'no-oficial' }, el('b', { text: 'Aplicación no oficial' }),
        el('p', { text: 'Esta aplicación no es de la empresa. Se hizo para ayudar a los trabajadores a llevar el control de sus horas y bonos.' }),
        el('p', { text: 'Lo que anotes aquí no cambia tu pago: para eso vale el registro de la empresa.' })),
      el('label', { for: 'rut', text: 'RUT' }), rut,
      el('label', { for: 'pin', text: 'Clave (6 números)' }), pin,
      error,
      el('div', { class: 'fila-btn' }, boton),
      el('p', { class: 'nota', text: '¿Es tu primera vez u olvidaste tu clave? Pregúntale a tu administrador.' }),
      enApp() || instalada ? null : el('div', { class: 'instalar' },
        el('button', { class: 'btn sec ancho', type: 'button', text: 'Instalar en el celular', onclick: instalar })),
      el('p', { class: 'cambio-app' }, el('a', { href: 'admin.html', text: 'Entrar como administrador' })),
      HB_API.modo === 'demo' ? el('p', { class: 'nota', text: 'Modo demo: primero crea las cuentas en el panel del administrador (pestaña Trabajadores).' }) : null
    );
    let enviando = false;
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      if (enviando) return;
      error.classList.add('oculto');
      const r = HB.normalizarRut(rut.value);
      if (!HB.rutValido(r)) return mostrar(error, 'Revisa tu RUT (con guion y dígito verificador).');
      if (!/^\d{6}$/.test(pin.value)) return mostrar(error, 'La clave tiene 6 números.');
      enviando = true; boton.disabled = true; boton.textContent = 'Entrando…';
      try {
        const res = await HB_API.llamar('hb_login', { p_rut: r, p_pin: pin.value });
        if (!res || !res.ok || !res.token) throw new Error((res && res.error) || 'No se pudo entrar.');
        estado.token = res.token; sessionStorage.setItem(LLAVE_TOKEN, res.token);
        HB.cerrarVelos(); // por si quedaron abiertos los pasos de instalación
        iniciar();
      } catch (e) {
        mostrar(error, e.message);
        enviando = false; boton.disabled = false; boton.textContent = 'Entrar';
      }
    });
    limpiar(app).appendChild(form);
    rut.focus();
  }

  // ---------------- Cambio de clave ----------------
  function pantallaCambioPin() {
    barra();
    const inicial = !!estado.info && !!estado.info.debe_cambiar; // sigue con la clave de su RUT
    estado.vista = 'clave'; estado.seq++; // una carga de período que venga en camino ya no repinta encima
    // ¿El servidor ya tiene la clave cambiada? (sirve cuando la respuesta del cambio se perdió)
    const yaCambiada = async () => {
      try { const i = await HB_API.llamar('hb_mi_info', { p_token: estado.token }); return !!i && i.debe_cambiar === false; }
      catch (e) { return false; }
    };
    const campo = (id, ac) => el('input', { type: 'password', id, inputmode: 'numeric', maxlength: 6, autocomplete: ac });
    const actual = campo('pin_actual', 'current-password'), nueva = campo('pin_nueva', 'new-password'), repite = campo('pin_repite', 'new-password');
    const error = el('div', { class: 'error oculto', role: 'alert' });
    const boton = el('button', { class: 'btn ancho', type: 'submit', text: 'Guardar mi nueva clave' });
    const form = el('form', { class: 'tarjeta login', novalidate: true },
      el('h1', { text: 'Cambiar mi clave' }),
      el('p', { class: 'sub', text: 'Elige 6 números que solo tú sepas.' }),
      el('label', { for: 'pin_actual', text: inicial ? 'Clave actual (los 6 primeros números de tu RUT)' : 'Clave actual' }), actual,
      el('label', { for: 'pin_nueva', text: 'Nueva clave (6 números)' }), nueva,
      el('label', { for: 'pin_repite', text: 'Repite la nueva clave' }), repite,
      el('p', { class: 'nota', text: 'No uses los números de tu RUT, tu fecha de nacimiento, ni 123456.' }),
      error,
      el('div', { class: 'fila-btn' }, boton,
        el('button', { class: 'btn sec ancho', type: 'button', text: 'Cancelar', onclick: () => iniciar() }))
    );
    let enviando = false;
    form.addEventListener('submit', async ev => {
      ev.preventDefault(); if (enviando) return;
      error.classList.add('oculto');
      if (!/^\d{6}$/.test(actual.value)) return mostrar(error, 'Escribe tu clave actual (6 números).');
      if (!/^\d{6}$/.test(nueva.value)) return mostrar(error, 'La nueva clave debe tener exactamente 6 números.');
      if (nueva.value !== repite.value) return mostrar(error, 'Las dos claves nuevas no coinciden.');
      enviando = true; boton.disabled = true;
      try {
        const r = await HB_API.llamar('hb_cambiar_pin', { p_token: estado.token, p_actual: actual.value, p_nuevo: nueva.value });
        if (!r || !r.ok) {
          if (r && r.cerrada) return salir(true, r.error);
          // «Clave actual incorrecta» puede ser que el cambio anterior sí entró y se perdió la respuesta: se comprueba.
          if (inicial && await yaCambiada()) { aviso('Tu clave nueva ya había quedado guardada.'); return iniciar(); }
          throw new Error((r && r.error) || 'No se pudo cambiar la clave.');
        }
        aviso('Listo, tu clave quedó cambiada.');
        iniciar();
      } catch (e) {
        if (e.codigo === 'HB_SESION') return salir(true);
        if (e.codigo === 'HB_RED') {
          // Sin respuesta: puede que el cambio sí haya entrado. Se comprueba antes de pedir un reintento.
          if (inicial && await yaCambiada()) { aviso('Listo, tu clave quedó cambiada.'); return iniciar(); }
          mostrar(error, e.message + (inicial ? '' : ' Si al reintentar dice que la clave actual no es correcta, es que tu clave nueva sí quedó guardada: úsala desde ahora.'));
        } else mostrar(error, e.message);
        enviando = false; boton.disabled = false;
      }
    });
    limpiar(app).appendChild(form);
    actual.focus();
  }

  // ---------------- Pantalla principal ----------------
  async function iniciar() {
    barra(); estado.vista = 'cargando';
    limpiar(app).appendChild(el('p', { class: 'nota', text: 'Cargando…' }));
    try {
      const info = await api('hb_mi_info');
      if (!info || !info.rut || !info.hoy) throw new Error('El servidor respondió algo inesperado. Recarga la página.');
      estado.info = info; estado.infoCuando = Date.now();
      document.getElementById('subtitulo').textContent = info.nombre;
      if (info.version && info.version !== HB_API.VERSION_ESQUEMA) aviso('Hay una versión nueva de la página. Recárgala cuando puedas.', 'error');
      if (estado.borrador && estado.borrador.rut !== info.rut) ponerBorrador(null);
      const b = estado.borrador;
      const listo = await cargarPeriodo(b ? HB.periodoDe(b.fecha) : (estado.periodo || HB.periodoDe(info.hoy)));
      if (listo && b && estado.borrador === b) {
        // El borrador se conserva hasta que se guarde o se cancele: si la página se recarga de nuevo, no se pierde.
        if (editable(b.fecha)) editor(b.fecha, b.datos);
        else { ponerBorrador(null); aviso('Lo que estabas anotando del ' + HB.fechaCorta(b.fecha) + ' ya no se puede guardar: ese día quedó cerrado.', 'error'); }
      }
    } catch (e) {
      if (!sigueDentro(e)) return;
      limpiar(app).append(el('div', { class: 'error', text: e.message }),
        el('div', { class: 'fila-btn' }, el('button', { class: 'btn', type: 'button', text: 'Reintentar', onclick: () => iniciar() }),
          el('button', { class: 'btn sec', type: 'button', text: 'Salir', onclick: () => salir(false) })));
    }
  }

  // Trae los registros de un período y recién entonces cambia lo que se muestra.
  // Si mientras tanto se pidió otro período, esta respuesta se descarta.
  async function cargarPeriodo(p) {
    const n = ++estado.seq;
    const lista = await api('hb_mis_registros', { p_desde: p.desde, p_hasta: p.hasta });
    if (n !== estado.seq || !estado.token) return false;
    if (!Array.isArray(lista)) throw new Error('El servidor respondió algo inesperado. Inténtalo de nuevo.');
    estado.periodo = p;
    estado.registros = new Map(lista.map(r => [r.fecha, r]));
    pintar();
    return true;
  }

  // Con la pestaña abierta de un día para otro, «hoy» y el cierre cambian: se refrescan al volver.
  async function refrescarInfo() {
    if (!estado.token || !estado.info || document.querySelector('.velo')) return;
    if (HB.hoyChile() === estado.info.hoy && Date.now() - estado.infoCuando < 10 * 60000) return;
    try {
      const info = await api('hb_mi_info');
      if (!info || !info.hoy || !estado.info) return;
      const cambio = info.hoy !== estado.info.hoy || info.cerrado_hasta !== estado.info.cerrado_hasta;
      const veiaActual = !!estado.periodo && estado.periodo.desde === HB.periodoDe(estado.info.hoy).desde;
      estado.info = info; estado.infoCuando = Date.now();
      if (cambio && estado.periodo && estado.vista === 'lista' && !document.querySelector('.velo')) {
        pintar();
        const nuevo = HB.periodoDe(info.hoy); // el 21 parte otro período: se pasa solo al que contiene hoy
        if (veiaActual && nuevo.desde !== estado.periodo.desde) await cargarPeriodo(nuevo);
      }
    } catch (e) { /* sin señal: se reintenta la próxima vez */ }
  }
  // Si la app quedó abierta desde ayer, primero se pone al día: «hoy» nunca debe abrir el día anterior.
  async function anotarHoy() {
    if (HB.hoyChile() !== estado.info.hoy) {
      const antes = estado.infoCuando;
      await refrescarInfo();
      if (!estado.info) return;
      if (estado.infoCuando === antes) return aviso('No se pudo comprobar la fecha de hoy. Revisa tu señal e inténtalo de nuevo.', 'error');
    }
    editor(estado.info.hoy);
  }
  // Al apagar la pantalla, cambiar de app o recargar, lo que está a medio escribir queda guardado en la pestaña.
  function rescatar() {
    const ed = estado.editor;
    if (ed && estado.info && ed.sucio()) ponerBorrador({ rut: estado.info.rut, fecha: ed.fecha, datos: ed.leer() });
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) rescatar(); else refrescarInfo(); });
  window.addEventListener('pagehide', rescatar);
  window.addEventListener('focus', refrescarInfo);

  const limiteAntiguo = () => HB.sumarDias(estado.info.hoy, -DIAS_ATRAS);
  function editable(f) { return !!estado.info && f <= estado.info.hoy && f > estado.info.cerrado_hasta && f >= limiteAntiguo(); }

  function totales() {
    const t = {}; HB.NUMERICOS.forEach(c => { t[c.k] = 0; });
    for (const r of estado.registros.values()) HB.NUMERICOS.forEach(c => { t[c.k] += HB.num(r[c.k]); });
    return t;
  }

  // ---------------- Resumen del período ----------------
  function abrirResumen() {
    if (document.querySelector('.velo') || estado.vista !== 'lista') return;
    const p = estado.periodo, t = totales();
    const regs = Array.from(estado.registros.values()).sort((a, b) => a.fecha.localeCompare(b.fecha));
    const conHoras = regs.filter(r => HB.num(r.h_trab) + HB.num(r.h_extra) + HB.num(r.h_emerg) + HB.num(r.h_conduc) > 0);
    const sinAnotar = HB.diasEntre(p.desde, p.hasta).filter(f => f <= estado.info.hoy && !estado.registros.has(f));
    const fila = (nombre, valor, detalle) => el('li', { class: valor === '0' ? 'cero' : null },
      el('div', { class: 'que' }, el('span', { text: nombre }), detalle ? el('small', { text: detalle }) : null), el('b', { text: valor }));
    const filas = tipo => HB.NUMERICOS.filter(c => c.tipo === tipo).map(c => fila(c.nombre, HB.fmtNum(t[c.k]) + (tipo === 'horas' && t[c.k] ? ' h' : ''),
      // En los bonos se muestra qué días fueron, para revisarlos contra el pago.
      tipo === 'bono' ? regs.filter(r => HB.num(r[c.k])).map(r => HB.fechaCorta(r.fecha) + (HB.num(r[c.k]) > 1 ? ' ×' + HB.num(r[c.k]) : '')).join(' · ') : ''));
    const faenas = new Map();
    regs.forEach(r => { const k = r.faena || 'Sin código'; faenas.set(k, (faenas.get(k) || 0) + 1); });
    const grupo = (titulo, ...hijos) => [el('h3', { text: titulo }), el('ul', { class: 'resumen' }, ...hijos)];
    const hoja = el('div', { class: 'hoja' },
      el('h2', { text: 'Resumen del período' }),
      el('p', { class: 'nota', text: HB.nombrePeriodo(p) + ' · ' + estado.info.nombre }),
      ...grupo('Horas', ...filas('horas')),
      ...grupo('Bonos', ...filas('bono')),
      ...grupo('Días', fila('Días con horas', String(conHoras.length)), fila('Días anotados', String(regs.length)),
        fila('Días sin anotar', String(sinAnotar.length), sinAnotar.map(HB.fechaCorta).join(' · '))),
      faenas.size ? grupo('Faena o código', ...Array.from(faenas).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([k, n]) => fila(k, n + (n === 1 ? ' día' : ' días')))) : null,
      el('p', { class: 'nota-daily', text: 'Es lo que tú anotaste. Lo que se paga es lo que aparece en el Daily Pago.' }),
      el('div', { class: 'fila-btn no-imprimir' }, el('button', { class: 'btn ancho', type: 'button', text: 'Cerrar', onclick: () => modal.cerrar(false) })));
    const modal = HB.abrirVelo(hoja, { titulo: 'Resumen del período', alCerrar: refrescarInfo });
    hoja.querySelector('button').focus({ preventScroll: true });
  }

  function lineaDia(r) {
    if (!r) return { l1: 'Sin anotar', l2: '' };
    const h = [];
    if (HB.num(r.h_trab)) h.push(HB.fmtNum(r.h_trab) + ' h');
    if (HB.num(r.h_extra)) h.push('+' + HB.fmtNum(r.h_extra) + ' HE');
    if (HB.num(r.h_emerg)) h.push(HB.fmtNum(r.h_emerg) + ' h emerg.');
    if (HB.num(r.h_conduc)) h.push(HB.fmtNum(r.h_conduc) + ' h conduc.');
    return { l1: (r.faena || '—') + (h.length ? '  ·  ' + h.join('  ') : ''), l2: r.obs || '' };
  }
  function chipsBonos(r) {
    if (!r) return [];
    const out = [];
    if (HB.num(r.turno_noche)) out.push(el('span', { class: 'chip', text: 'T. noche' }));
    if (HB.num(r.altura)) out.push(el('span', { class: 'chip', text: 'Altura' }));
    if (HB.num(r.disponibilidad)) out.push(el('span', { class: 'chip', text: 'Disponib. ×' + r.disponibilidad }));
    if (HB.num(r.emergencia)) out.push(el('span', { class: 'chip', text: 'Emerg. ×' + r.emergencia }));
    if (HB.num(r.festivo)) out.push(el('span', { class: 'chip', text: 'Festivo' }));
    return out;
  }

  function pintar() {
    estado.vista = 'lista';
    const p = estado.periodo, hoy = estado.info.hoy, cerrado = estado.info.cerrado_hasta;
    const t = totales();
    const dias = HB.diasEntre(p.desde, p.hasta);
    const anotados = dias.filter(f => estado.registros.has(f)).length;
    const pendientes = dias.filter(f => editable(f) && !estado.registros.has(f)).length;
    // Períodos de pago: siempre del 21 al 20. Se elige de la lista o se avanza con las flechas.
    const periodos = HB.ultimosPeriodos(hoy, PERIODOS_VISIBLES);
    const pos = periodos.findIndex(x => x.desde === p.desde);
    const btnAnt = el('button', { class: 'btn sec chico', type: 'button', text: '◀', 'aria-label': 'Período anterior', disabled: pos === periodos.length - 1, onclick: () => cambiarPeriodo(pos + 1) });
    const btnSig = el('button', { class: 'btn sec chico', type: 'button', text: '▶', 'aria-label': 'Período siguiente', disabled: pos <= 0, onclick: () => cambiarPeriodo(pos - 1) });
    const lisPer = el('select', { id: 'periodo', onchange: () => cambiarPeriodo(Number(lisPer.value)) },
      ...periodos.map((x, i) => el('option', { value: String(i), text: HB.nombrePeriodo(x) })));
    lisPer.value = String(pos);
    const sel = el('div', { class: 'tarjeta' }, el('label', { class: 'etq-periodo', for: 'periodo', text: (pos === 0 ? 'Período actual' : 'Período anterior') + ' (del 21 al 20)' }),
      el('div', { class: 'periodo' }, btnAnt, lisPer, btnSig));
    async function cambiarPeriodo(i) {
      btnAnt.disabled = btnSig.disabled = lisPer.disabled = true; app.classList.add('cargando');
      try {
        await cargarPeriodo(periodos[i]);
      } catch (e) {
        if (!sigueDentro(e)) return;
        aviso(e.message, 'error');
        if (estado.periodo === p && estado.vista === 'lista') pintar(); // se queda en el período que ya estaba, sin mezclar datos
      } finally { app.classList.remove('cargando'); }
    }

    // Mientras siga con la clave de su RUT se le recomienda cambiarla (no se le obliga).
    const avisoClave = estado.info.debe_cambiar ? el('div', { class: 'aviso-clave' },
      el('p', { text: 'Tu clave todavía son los números de tu RUT. Cámbiala para que nadie más pueda entrar.' }),
      el('button', { class: 'btn chico', type: 'button', text: 'Cambiar mi clave', onclick: () => pantallaCambioPin() })) : null;
    const btnHoy = hoy >= p.desde && hoy <= p.hasta && editable(hoy)
      ? el('button', { class: 'btn ancho', type: 'button', text: estado.registros.has(hoy) ? 'Corregir hoy' : 'Anotar hoy', onclick: anotarHoy }) : null;

    const kpi = (v, txt, cls) => el('div', { class: 'kpi ' + (cls || '') }, el('b', { text: v }), el('span', { text: txt }));
    const tot = el('div', { class: 'tarjeta' },
      el('div', { class: 'totales corto' },
        kpi(String(anotados), 'días anotados'),
        kpi(String(pendientes), 'días por anotar', pendientes ? 'ambar' : 'verde'),
        kpi(HB.fmtNum(t.h_trab), 'horas trabajadas'),
        kpi(HB.fmtNum(t.h_extra), 'horas extra')),
      el('div', { class: 'acciones' }, btnHoy,
        el('button', { class: 'btn ancho' + (btnHoy ? ' sec' : ''), type: 'button', text: 'Ver resumen del período', onclick: abrirResumen })),
      el('p', { class: 'nota-daily', text: 'Este registro es tu respaldo personal. Lo que se paga es lo que aparece en el Daily Pago; si ves una diferencia, coméntala con tu administrador.' })
    );

    const lista = el('ul', { class: 'dias' });
    for (const f of dias) { // siempre el período completo, del 21 al 20
      const r = estado.registros.get(f);
      const bloq = f <= cerrado, antiguo = !bloq && f < limiteAntiguo(), futuro = f > hoy, fijo = bloq || antiguo || futuro;
      const { l1, l2 } = futuro ? { l1: '', l2: '' } : lineaDia(r);
      let est;
      if (futuro) est = el('span', { class: 'chip gris', text: 'Aún no' });
      else if (bloq) est = el('span', { class: 'chip gris', text: 'Cerrado' });
      else if (antiguo) est = el('span', { class: 'chip gris', text: 'Antiguo' });
      else if (r) est = el('span', { class: 'chip ok', text: 'Anotado' });
      else est = el('span', { class: 'chip medio', text: 'Falta' });
      const li = el('li', { class: 'dia' + (f === hoy ? ' hoy' : '') + (futuro ? ' futuro' : fijo ? ' cerrado' : ''), tabindex: fijo ? null : '0', role: fijo ? null : 'button' },
        el('div', { class: 'fecha' }, el('b', { text: HB.fechaCorta(f) }), el('span', { text: HB.diaSemana(f) + (f === hoy ? ' · hoy' : '') })),
        el('div', { class: 'info' }, el('div', { class: 'linea1', text: l1 }), el('div', { class: 'linea2' }, l2 ? el('span', { text: l2 + ' ' }) : null, ...chipsBonos(r))),
        el('div', { class: 'estado' }, est)
      );
      if (!fijo) {
        li.addEventListener('click', () => editor(f));
        li.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); editor(f); } });
      } else {
        li.addEventListener('click', () => aviso(futuro ? 'Ese día todavía no llega: podrás anotarlo cuando corresponda.' : bloq ? 'Ese día ya está cerrado (período pagado).' : 'Ese día es demasiado antiguo para modificarlo (más de ' + DIAS_ATRAS + ' días).', 'error'));
      }
      lista.appendChild(li);
    }
    const cuerpo = el('div', { class: 'tarjeta' }, el('h2', { text: 'Mis días' }),
      el('p', { class: 'nota', text: 'Toca un día para anotar o corregir. Puedes anotar hasta hoy.' }), lista);
    const pie = el('div', { class: 'fila-btn no-imprimir' },
      el('button', { class: 'btn sec', type: 'button', text: 'Cambiar mi clave', onclick: () => pantallaCambioPin() }),
      el('button', { class: 'btn sec', type: 'button', text: 'Salir', onclick: () => salir(false) }));
    limpiar(app).append(...[avisoClave, sel, tot, cuerpo, pie].filter(Boolean));
  }

  // ---------------- Editor de un día ----------------
  // borrador: datos a medio escribir que se recuperan tras volver a entrar.
  function editor(fecha, borrador) {
    if (document.querySelector('.velo')) return; // ya hay un editor abierto (doble toque)
    if (estado.vista !== 'lista' || !editable(fecha)) return;
    const r = estado.registros.get(fecha) || null;
    const ayer = estado.registros.get(HB.sumarDias(fecha, -1)) || null;
    const v = Object.assign({ faena: '', h_trab: '', h_extra: '', h_emerg: '', h_conduc: '', turno_noche: 0, altura: 0, disponibilidad: 0, emergencia: 0, festivo: 0, obs: '' }, r || {}, borrador || {});
    let sucio = !!borrador, guardando = false;
    const tocar = () => { sucio = true; };

    const faenaSel = el('select', { id: 'faena' }, el('option', { value: '', text: '— Elige —' }),
      ...HB.CODIGOS_FAENA.map(c => el('option', { value: c, text: c })), el('option', { value: '__otro', text: 'Otro…' }));
    const faenaOtro = el('input', { type: 'text', maxlength: 20, placeholder: 'Escribe el código', class: 'oculto', 'aria-label': 'Otro código de faena', autocapitalize: 'characters' });
    const fijarFaena = f => {
      f = HB.normalizarFaena(f);
      if (!f) { faenaSel.value = ''; faenaOtro.classList.add('oculto'); }
      else if (HB.CODIGOS_FAENA.includes(f)) { faenaSel.value = f; faenaOtro.classList.add('oculto'); }
      else { faenaSel.value = '__otro'; faenaOtro.value = f; faenaOtro.classList.remove('oculto'); }
    };
    faenaSel.addEventListener('change', () => { faenaOtro.classList.toggle('oculto', faenaSel.value !== '__otro'); if (faenaSel.value === '__otro') faenaOtro.focus(); });
    fijarFaena(v.faena);

    const numero = (k, val) => el('input', { type: 'number', id: k, min: 0, max: 24, step: 0.5, inputmode: 'decimal', value: HB.num(val) ? String(HB.num(val)) : '' });
    const iT = numero('h_trab', v.h_trab), iE = numero('h_extra', v.h_extra), iEm = numero('h_emerg', v.h_emerg), iC = numero('h_conduc', v.h_conduc);
    const horas = [iT, iE, iEm, iC];
    const rapidos = (input, vals) => el('div', { class: 'rapidos' }, ...vals.map(x => el('button', { type: 'button', text: String(x), onclick: () => { input.value = String(x); tocar(); } })));

    const check = (k, txt) => {
      const c = el('input', { type: 'checkbox', id: 'c_' + k }); c.checked = !!HB.num(v[k]);
      return { input: c, nodo: el('div', { class: 'inter' }, el('label', { for: 'c_' + k, text: txt }), c) };
    };
    const contador = (k, txt, max) => {
      let n = Math.max(0, Math.min(max, Math.trunc(HB.num(v[k]))));
      const out = el('output', { text: String(n), 'aria-label': txt });
      const fijar = x => { n = Math.max(0, Math.min(max, x)); out.textContent = String(n); tocar(); };
      return {
        valor: () => n, fijar,
        nodo: el('div', { class: 'inter' }, el('span', { class: 'etq', text: txt }),
          el('div', { class: 'contador' },
            el('button', { type: 'button', text: '−', 'aria-label': 'Restar ' + txt, onclick: () => fijar(n - 1) }), out,
            el('button', { type: 'button', text: '+', 'aria-label': 'Sumar ' + txt, onclick: () => fijar(n + 1) })))
      };
    };
    const cTN = check('turno_noche', 'Turno noche'), cAl = check('altura', 'Bono altura'), cFe = check('festivo', 'Festivo');
    const cDi = contador('disponibilidad', 'Disponibilidad', 3), cEm = contador('emergencia', 'Emergencias', 5);
    const obs = el('textarea', { id: 'obs', maxlength: 300, placeholder: 'Opcional: algo que quieras dejar anotado (ej. llamado de emergencia a las 03:00)' }); obs.value = v.obs || '';
    const error = el('div', { class: 'error oculto', role: 'alert' });

    const leerDatos = () => ({
      faena: faenaSel.value === '__otro' ? HB.normalizarFaena(faenaOtro.value) : faenaSel.value,
      h_trab: iT.value, h_extra: iE.value, h_emerg: iEm.value, h_conduc: iC.value,
      turno_noche: cTN.input.checked ? 1 : 0, altura: cAl.input.checked ? 1 : 0, festivo: cFe.input.checked ? 1 : 0,
      disponibilidad: cDi.valor(), emergencia: cEm.valor(), obs: obs.value
    });

    const btnGuardar = el('button', { class: 'btn', type: 'submit', text: 'Guardar día' });
    const btnCancelar = el('button', { class: 'btn sec', type: 'button', text: 'Cancelar', onclick: () => modal.cerrar(false) });
    const btnBorrar = r ? el('button', { class: 'btn peligro', type: 'button', text: 'Borrar día', onclick: async () => {
      if (guardando || !confirm('¿Borrar lo anotado el ' + HB.fechaCorta(fecha) + '?')) return;
      ocupado(true, 'Borrando…');
      try {
        await api('hb_borrar_registro', { p_fecha: fecha });
        ponerBorrador(null); estado.registros.delete(fecha); modal.cerrar(true); pintar(); aviso('Día borrado.');
      } catch (e) {
        if (!sigueDentro(e)) return;
        ocupado(false); mostrar(error, e.message);
      }
    } }) : null;
    function ocupado(si, texto) {
      guardando = si;
      [btnGuardar, btnCancelar, btnBorrar].forEach(b => { if (b) b.disabled = si; });
      btnGuardar.textContent = si ? (texto || 'Guardando…') : 'Guardar día';
    }

    const form = el('form', { class: 'hoja', novalidate: true },
      el('h2', { text: HB.fechaLarga(fecha) }),
      borrador ? el('p', { class: 'nota-daily', text: 'Recuperamos lo que estabas anotando. Revísalo y toca «Guardar día».' }) : null,
      el('div', { class: 'rapidos' },
        el('button', { type: 'button', text: 'Día de descanso (D)', onclick: () => {
          fijarFaena('D'); horas.forEach(i => { i.value = ''; });
          [cTN, cAl, cFe].forEach(c => { c.input.checked = false; }); cDi.fijar(0); cEm.fijar(0); tocar();
        } }),
        ayer ? el('button', { type: 'button', text: 'Copiar día anterior', onclick: () => {
          fijarFaena(ayer.faena); iT.value = HB.num(ayer.h_trab) || ''; iE.value = HB.num(ayer.h_extra) || '';
          iEm.value = HB.num(ayer.h_emerg) || ''; iC.value = HB.num(ayer.h_conduc) || '';
          cTN.input.checked = !!HB.num(ayer.turno_noche); cAl.input.checked = !!HB.num(ayer.altura); // el festivo no se copia: es de esa fecha
          tocar();
        } }) : null),
      el('label', { for: 'faena', text: 'Faena o código del día' }), faenaSel, faenaOtro,
      el('div', { class: 'grid2' },
        el('div', {}, el('label', { for: 'h_trab', text: 'Horas trabajadas' }), iT, rapidos(iT, [8, 9, 12])),
        el('div', {}, el('label', { for: 'h_extra', text: 'Horas extra' }), iE, rapidos(iE, [0, 3, 4])),
        el('div', {}, el('label', { for: 'h_emerg', text: 'Horas turno emergencia' }), iEm),
        el('div', {}, el('label', { for: 'h_conduc', text: 'Horas de conducción' }), iC)
      ),
      el('p', { class: 'etq-grupo', text: 'Bonos del día' }),
      el('div', { class: 'interruptores' }, cTN.nodo, cAl.nodo, cFe.nodo, cDi.nodo, cEm.nodo),
      el('label', { for: 'obs', text: 'Observación' }), obs,
      error,
      el('div', { class: 'fila-btn' }, btnGuardar, btnCancelar, btnBorrar)
    );
    form.addEventListener('input', tocar);
    form.addEventListener('change', tocar);
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      if (guardando) return;
      error.classList.add('oculto');
      // Un campo numérico con texto no válido entrega '' y se guardaría 0 sin avisar: se revisa antes.
      for (const i of horas) {
        const n = Number(String(i.value).replace(',', '.'));
        if ((i.validity && i.validity.badInput) || (i.value !== '' && (!isFinite(n) || n < 0 || n > 24))) {
          mostrar(error, 'Las horas deben ser un número entre 0 y 24 (por ejemplo 3 o 3,5).'); i.focus(); return;
        }
      }
      const datos = leerDatos();
      if (!datos.faena && !horas.some(i => HB.num(i.value)) && !datos.turno_noche && !datos.altura && !datos.festivo && !datos.disponibilidad && !datos.emergencia) {
        return mostrar(error, 'Anota al menos la faena o las horas del día.');
      }
      if (HB.num(iT.value) + HB.num(iE.value) > 24) return mostrar(error, 'Horas trabajadas más horas extra no pueden pasar de 24.');
      ocupado(true);
      // Si la sesión vence justo ahora, lo escrito se guarda para recuperarlo al volver a entrar.
      ponerBorrador({ rut: estado.info.rut, fecha, datos });
      try {
        const guardado = await api('hb_guardar_registro', { p_fecha: fecha, p_datos: datos });
        ponerBorrador(null);
        if (!guardado || guardado.fecha !== fecha) throw new Error('El servidor respondió algo inesperado. Revisa si el día quedó guardado.');
        if (estado.periodo && fecha >= estado.periodo.desde && fecha <= estado.periodo.hasta) estado.registros.set(fecha, guardado);
        modal.cerrar(true); pintar(); aviso('Día ' + HB.fechaCorta(fecha) + ' guardado.');
      } catch (e) {
        if (e.codigo === 'HB_SESION') return;          // ya está en la pantalla de ingreso, con el borrador a salvo
        // Sin señal: el borrador se queda, por si se apaga el celular o se recarga antes de reintentar.
        if (e.codigo !== 'HB_RED') ponerBorrador(null);
        if (!sigueDentro(e)) return;
        ocupado(false); mostrar(error, e.message);
      }
    });
    const modal = HB.abrirVelo(form, {
      titulo: 'Anotar ' + HB.fechaLarga(fecha),
      puedeCerrar: () => {
        if (guardando || (sucio && !confirm('¿Salir sin guardar lo que escribiste?'))) return false;
        ponerBorrador(null); return true;
      },
      alCerrar: () => { if (estado.editor === reg) estado.editor = null; }
    });
    const reg = { fecha, leer: leerDatos, sucio: () => sucio && !guardando };
    estado.editor = reg;
    faenaSel.focus();
  }

  // Arranque
  if (estado.token) iniciar(); else pantallaLogin('');
})();
