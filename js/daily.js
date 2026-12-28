// Lector del Daily Pago (.xlsx) y comparador contra lo que anotaron los
// trabajadores. Todo corre en el navegador: el Excel no se sube a ningún lado.
// Requiere SheetJS (global XLSX).
(function () {
  'use strict';

  const clave = s => String(s ?? '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z]/g, '');
  const DIA_SEM = /^(LUN|MAR|MIE|JUE|VIE|SAB|DOM)/;
  const N_SEM = { DOM: 0, LUN: 1, MAR: 2, MIE: 3, JUE: 4, VIE: 5, SAB: 6 };
  const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
  const MAX_AVISOS = 300;

  // Etiquetas de la columna E del Daily → concepto de la app.
  // Hay dos formatos y se leen ambos. Hasta mediados de diciembre de 2026: «H EXTRAS», «H TURNO EMERG.» y el bloque de BONOS
  // parte en «HORAS EXTRAS». Desde entonces: «HORAS EXTRAS», «EMERGENCIA» (en TSS son HORAS; en BONOS, cantidad) y BONOS parte en «FAENA».
  const ETIQ_TSS = { FAENA: 'faena', HTRABAJ: 'h_trab', HEXTRAS: 'h_extra', HORASEXTRAS: 'h_extra', HTURNOEMERG: 'h_emerg', EMERGENCIA: 'h_emerg', HORASCONDUC: 'h_conduc', TURNONOCHE: 'turno_noche' };
  const ETIQ_BONOS = { FAENA: '_faena', HORASEXTRAS: '_he', TURNONOCHE: 'turno_noche_bonos', ALTURA: 'altura', DISPONIBILIDAD: 'disponibilidad', EMERGENCIA: 'emergencia', FESTIVO: 'festivo' };
  const NOMBRE_CONCEPTO = { h_trab: 'H TRABAJ.', h_extra: 'H EXTRAS', h_emerg: 'H TURNO EMERG.', h_conduc: 'HORAS CONDUC.', turno_noche: 'TURNO NOCHE', turno_noche_bonos: 'TURNO NOCHE', altura: 'ALTURA', disponibilidad: 'DISPONIBILIDAD', emergencia: 'EMERGENCIA', festivo: 'FESTIVO' };

  function filas(ws) { return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true }); }
  const diaSemanaIso = s => { const [a, m, d] = s.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d)).getUTCDay(); };
  const fechaReal = (a, m, d) => { const s = HB.iso(a, m, d); return HB.sumarDias(s, 0) === s ? s : null; };

  // Busca la fila de encabezado (la que dice "Rut" en la columna D).
  function filaEncabezado(rows) {
    for (let i = 0; i < Math.min(rows.length, 15); i++) {
      const r = rows[i] || [];
      if (clave(r[3]) === 'RUT') return i;
    }
    return -1;
  }
  // Columnas de días: encabezado con nombre de día (Lun, Mar., ...) y debajo el número del día.
  function columnasDia(rows, hr) {
    const h = rows[hr] || [], n = rows[hr + 1] || [], out = [];
    for (let c = 0; c < h.length; c++) {
      const k = clave(h[c]);
      const dia = typeof n[c] === 'string' && /^\s*\d{1,2}\s*$/.test(n[c]) ? Number(n[c]) : n[c];
      if (DIA_SEM.test(k) && Number.isInteger(dia) && dia >= 1 && dia <= 31) out.push({ c, dia, sem: N_SEM[k.slice(0, 3)] });
    }
    return out;
  }
  function mesDeHoja(rows, hr, cols) {
    const fila = rows[hr - 1] || [];
    for (let c = cols.length ? cols[0].c : 0; c < fila.length; c++) {
      const i = MESES.indexOf(clave(fila[c]));
      if (i >= 0) return i + 1;
    }
    return null;
  }
  // Deduce la fecha del primer día. El año se elige entre el anterior, el actual
  // y el siguiente: el que calza con el día de la semana que dice la hoja y queda
  // más cerca de hoy (así no depende solo del reloj del computador).
  function deducirInicio(mes, col0, avisos) {
    const hoy = HB.hoyChile(); const anioHoy = Number(hoy.slice(0, 4));
    const cand = [anioHoy - 1, anioHoy, anioHoy + 1].map(a => fechaReal(a, mes, col0.dia)).filter(Boolean);
    if (!cand.length) return null;
    const lejos = s => Math.abs(HB.diasEntre(s < hoy ? s : hoy, s < hoy ? hoy : s).length);
    const calzan = cand.filter(s => diaSemanaIso(s) === col0.sem).sort((a, b) => lejos(a) - lejos(b));
    if (calzan.length) return calzan[0];
    avisos.push('El día de la semana del primer día de la hoja no calza con ningún año cercano. Revisa la fecha de inicio antes de comparar.');
    return cand.sort((a, b) => lejos(a) - lejos(b))[0];
  }
  // Asigna fecha a cada columna partiendo de la fecha de inicio del período.
  function fecharColumnas(cols, inicio, avisos, hoja) {
    if (!cols.length) return [];
    const p0 = Number(inicio.slice(8, 10));
    if (cols[0].dia !== p0) avisos.push(`${hoja}: el primer día de la hoja es ${cols[0].dia}, pero el inicio indicado es ${inicio}. Revisa la fecha de inicio.`);
    const out = [];
    let f = inicio, malSemana = 0;
    for (let i = 0; i < cols.length; i++) {
      if (i > 0) {
        let g = HB.sumarDias(f, 1), pasos = 0;
        while (Number(g.slice(8, 10)) !== cols[i].dia && pasos < 31) { g = HB.sumarDias(g, 1); pasos++; }
        if (pasos > 0) avisos.push(`${hoja}: salto de fecha antes del día ${cols[i].dia} (columna ${XLSX.utils.encode_col(cols[i].c)}).`);
        f = g;
      }
      if (diaSemanaIso(f) !== cols[i].sem) malSemana++;
      out.push({ c: cols[i].c, fecha: f });
    }
    if (malSemana) avisos.push(`${hoja}: en ${malSemana} columnas el día de la semana del encabezado no calza con la fecha calculada. Lo más probable es que la fecha de inicio (o el año) esté mal: corrígela y vuelve a leer.`);
    return out;
  }

  // Separa la hoja en bloques (uno por persona). primera = etiqueta con que parte cada bloque.
  function bloques(rows, hr, etiquetas, primera, avisos, hoja) {
    const out = []; let cur = null;
    for (let i = hr + 2; i < rows.length; i++) {
      const r = rows[i] || [];
      const rutCelda = r[3];
      const hayRut = rutCelda !== null && rutCelda !== undefined && String(rutCelda).trim() !== '';
      const etq = clave(r[4]);
      if (hayRut && etq in etiquetas) {
        const rut = HB.normalizarRut(rutCelda);
        cur = { rut, rutOriginal: String(rutCelda).trim(), nombre: String(r[2] ?? r[0] ?? '').trim().replace(/\s+/g, ' '), cargo: null, filas: {}, fila: i + 1 };
        out.push(cur);
      } else if (!hayRut && etq === primera && r[2] && String(r[2]).trim()) {
        // Parte una persona nueva pero sin RUT: no se puede identificar y sus filas no deben caer en la persona anterior.
        avisos.push(`${hoja} fila ${i + 1}: «${String(r[2]).trim()}» no tiene RUT. No se lee.`);
        cur = null;
      }
      if (!cur) continue;
      if (i === cur.fila && r[2] && !cur.cargo) cur.cargo = String(r[2]).trim().replace(/\s+/g, ' '); // fila siguiente a la del nombre
      const k = etiquetas[etq];
      if (k && !cur.filas[k]) cur.filas[k] = r;
      // corta el bloque si la fila pertenece a otra persona (columna A distinta)
      if (r[0] && cur.nombre && clave(r[0]) !== clave(cur.nombre) && !hayRut) cur = null;
    }
    return out;
  }

  // Devuelve { n, raro }: raro = la celda trae algo que no es un número.
  function valorNum(v) {
    if (v === null || v === undefined) return { n: 0 };
    if (v instanceof Date) return { n: 0, raro: 'una fecha u hora' };
    if (typeof v === 'number') return { n: isFinite(v) ? v : 0 };
    if (typeof v === 'boolean') return { n: 0, raro: String(v) };
    if (typeof v === 'string') {
      const t = v.trim().replace(',', '.');
      if (!t) return { n: 0 };
      const n = Number(t);
      return isFinite(n) ? { n } : { n: 0, raro: '«' + v.trim().slice(0, 20) + '»' };
    }
    return { n: 0 };
  }
  function valorFaena(v) { if (v instanceof Date) return ''; return HB.normalizarFaena(v); }

  // inicio: 'AAAA-MM-DD' (normalmente el 21). Si es null se deduce de la hoja.
  // Si no se puede deducir, lanza un Error con .codigo = 'SIN_INICIO'.
  function leerDaily(arrayBuffer, inicio, nombreArchivo) {
    const wb = XLSX.read(arrayBuffer, { type: 'array', cellDates: true, cellFormula: false, cellHTML: false, cellStyles: false });
    const avisos = [];
    const hojasTss = wb.SheetNames.filter(n => /^TSS/i.test(n.trim()));
    const hojaBonos = wb.SheetNames.find(n => clave(n) === 'BONOS');
    if (!hojasTss.length) throw new Error('No encontré ninguna hoja "TSS…" en el archivo. ¿Es el Daily Pago?');
    if (!hojaBonos) avisos.push('No encontré la hoja BONOS: altura, disponibilidad, emergencia y festivo no se compararán.');
    const otrasBonos = wb.SheetNames.filter(n => n !== hojaBonos && /^BONOS/.test(clave(n)));
    if (otrasBonos.length) avisos.push('Hay más hojas de bonos que no se leen: ' + otrasBonos.join(', ') + '. Solo se usa la hoja «' + (hojaBonos || 'BONOS') + '».');

    // Deducir inicio si no viene.
    const rows0 = filas(wb.Sheets[hojasTss[0]]);
    const hr0 = filaEncabezado(rows0);
    if (hr0 < 0) throw new Error(`En la hoja ${hojasTss[0]} no encontré la fila de encabezado (columna D = "Rut").`);
    const cols0 = columnasDia(rows0, hr0);
    if (!cols0.length) throw new Error(`En la hoja ${hojasTss[0]} no encontré las columnas de días.`);
    const mes = mesDeHoja(rows0, hr0, cols0);
    const inicioDeducido = mes ? deducirInicio(mes, cols0[0], avisos) : null;
    if (inicio && !/^\d{4}-\d{2}-\d{2}$/.test(inicio)) throw new Error('La fecha de inicio no es válida.');
    const ini = inicio || inicioDeducido;
    if (!ini) {
      const e = new Error('No pude deducir la fecha de inicio del período (no encontré el mes sobre los días). Indícala a mano: el primer día de la hoja es el ' + cols0[0].dia + '.');
      e.codigo = 'SIN_INICIO'; e.primerDia = cols0[0].dia;
      throw e;
    }

    const personas = new Map();
    const vistos = new Map(); // rut → [ 'hoja fila' ] para avisar repetidos
    const persona = (b, hoja) => {
      if (!HB.rutValido(b.rut)) { avisos.push(`${hoja} fila ${b.fila}: RUT no válido "${b.rutOriginal}" (${b.nombre}). Se omite.`); return null; }
      let p = personas.get(b.rut);
      if (!p) { p = { rut: b.rut, nombre: b.nombre, cargo: b.cargo, dias: {}, hojas: [] }; personas.set(b.rut, p); }
      if (!p.cargo && b.cargo) p.cargo = b.cargo;
      if (!p.hojas.includes(hoja)) p.hojas.push(hoja);
      return p;
    };
    const repetido = (b, hoja, grupo) => {
      const k = grupo + '|' + b.rut; const donde = `${hoja} fila ${b.fila}`;
      if (vistos.has(k)) { vistos.get(k).push(donde); return true; }
      vistos.set(k, [donde]); return false;
    };
    const dia = (p, f) => (p.dias[f] = p.dias[f] || {});
    const raros = new Set();
    const avisarRaro = (p, k, hoja, fecha, que) => {
      const kk = p.rut + '|' + k;
      if (raros.has(kk)) return; raros.add(kk);
      avisos.push(`${hoja}: ${p.nombre}, fila ${NOMBRE_CONCEPTO[k] || k}, día ${HB.fechaCorta(fecha)}: la celda trae ${que} en vez de un número. Se toma como 0.`);
    };

    const fechasTodas = new Set();
    const leidos = new Set(); // conceptos cuya fila apareció al menos una vez en el archivo
    for (const hoja of hojasTss) {
      const rows = hoja === hojasTss[0] ? rows0 : filas(wb.Sheets[hoja]);
      const hr = filaEncabezado(rows); if (hr < 0) { avisos.push(`Hoja ${hoja}: sin encabezado, se omite.`); continue; }
      const cols = fecharColumnas(columnasDia(rows, hr), ini, avisos, hoja);
      cols.forEach(c => fechasTodas.add(c.fecha));
      for (const b of bloques(rows, hr, ETIQ_TSS, 'FAENA', avisos, hoja)) {
        const p = persona(b, hoja); if (!p) continue;
        repetido(b, hoja, 'TSS');
        const faltan = ['h_trab', 'h_extra'].filter(k => !b.filas[k]);
        if (faltan.length) avisos.push(`${hoja} fila ${b.fila}: a ${p.nombre} le falta la fila ${faltan.map(k => NOMBRE_CONCEPTO[k]).join(' y ')}.`);
        for (const [k, r] of Object.entries(b.filas)) {
          leidos.add(k);
          for (const { c, fecha } of cols) {
            const v = r[c];
            if (k === 'faena') { const f = valorFaena(v); if (f) dia(p, fecha).faena = f; }
            else {
              const x = valorNum(v);
              if (x.raro) avisarRaro(p, k, hoja, fecha, x.raro);
              if (x.n) dia(p, fecha)[k] = (dia(p, fecha)[k] || 0) + x.n;
            }
          }
        }
      }
    }
    if (hojaBonos) {
      const rows = filas(wb.Sheets[hojaBonos]);
      const hr = filaEncabezado(rows);
      if (hr < 0) avisos.push('Hoja BONOS: sin encabezado, se omite.');
      else {
        const cols = fecharColumnas(columnasDia(rows, hr), ini, avisos, hojaBonos);
        const conRut = r => r && r[3] !== null && r[3] !== undefined && String(r[3]).trim() !== '';
        const primera = rows.slice(hr + 2).some(r => conRut(r) && clave(r[4]) === 'FAENA') ? 'FAENA' : 'HORASEXTRAS';
        for (const b of bloques(rows, hr, ETIQ_BONOS, primera, avisos, hojaBonos)) {
          const p = persona(b, hojaBonos); if (!p) continue;
          repetido(b, hojaBonos, 'BONOS');
          for (const [k, r] of Object.entries(b.filas)) {
            if (k[0] === '_') continue; // filas de faena / horas extra de esta hoja: no son bonos
            leidos.add(k);
            for (const { c, fecha } of cols) {
              const x = valorNum(r[c]);
              if (x.raro) avisarRaro(p, k, hojaBonos, fecha, x.raro);
              if (!x.n) continue;
              const dd = dia(p, fecha);
              if (k === 'turno_noche_bonos') dd._tn_bonos = (dd._tn_bonos || 0) + x.n;
              else dd[k] = (dd[k] || 0) + x.n;
            }
          }
        }
      }
    }
    for (const [k, donde] of vistos) {
      if (donde.length < 2) continue;
      const p = personas.get(k.split('|')[1]);
      avisos.push(`${p ? p.nombre : k} aparece ${donde.length} veces (${donde.join('; ')}): sus valores se SUMARON. Si es un duplicado, corrige el Daily.`);
    }
    // Turno noche: manda la hoja TSS; si la persona no está en TSS, se usa BONOS.
    let ultima = null;
    for (const p of personas.values()) {
      const enTss = p.hojas.some(h => /^TSS/i.test(h));
      if (!enTss) avisos.push(`${p.nombre} está en BONOS pero no en TSS: no tiene horas en el Daily.`);
      for (const [f, d] of Object.entries(p.dias)) {
        if (!enTss && d._tn_bonos) d.turno_noche = d._tn_bonos;
        else if (enTss && d._tn_bonos && (d.turno_noche || 0) !== d._tn_bonos) {
          avisos.push(`${p.nombre} ${HB.fechaCorta(f)}: turno noche distinto entre TSS (${d.turno_noche || 0}) y BONOS (${d._tn_bonos}). Se usa TSS.`);
        }
        delete d._tn_bonos;
        if ((d.h_trab || 0) > 0 || (d.h_extra || 0) > 0 || (d.h_emerg || 0) > 0) { if (!ultima || f > ultima) ultima = f; }
      }
    }
    const fechas = Array.from(fechasTodas).sort();
    if (!fechas.length) throw new Error('No encontré columnas de días en las hojas TSS.');
    if (leidos.has('turno_noche_bonos')) leidos.add('turno_noche');
    // Un concepto cuya fila no aparece en NINGUNA persona no se compara: valdría 0 para todos y todo saldría como diferencia.
    const faltan = HB.NUMERICOS.filter(c => !leidos.has(c.k));
    const nAvisos = avisos.length;
    return {
      archivo: nombreArchivo || '', inicio: ini, inicioDeducido,
      desde: fechas[0], hasta: fechas[fechas.length - 1], ultimaFechaConHoras: ultima,
      personas: Array.from(personas.values()).sort((a, b) => a.nombre.localeCompare(b.nombre) || a.rut.localeCompare(b.rut)),
      conceptos: HB.NUMERICOS.filter(c => leidos.has(c.k)).map(c => c.k), noLeidos: faltan.map(c => c.nombre),
      hojas: hojasTss.concat(hojaBonos ? [hojaBonos] : []),
      avisos: avisos.slice(0, MAX_AVISOS), nAvisos
    };
  }

  // ------------------------------------------------------------------
  // Comparación. El Daily SIEMPRE manda: "diferencia" = anotó − Daily.
  // ------------------------------------------------------------------
  const TIPOS = {
    OK: 'Cuadra',
    MAS: 'Anotó más que el Daily',
    MENOS: 'Anotó menos que el Daily',
    FAENA: 'Faena distinta',
    SIN_REGISTRO: 'No anotó el día',
    NO_EN_DAILY: 'No está en el Daily'
  };
  // «OFICINA COQ.» = «OFICINA COQ», «INDUCCIÓN» = «INDUCCION»: tildes, puntos y espacios no son una faena distinta.
  const claveFaena = f => String(f || '').normalize('NFD').replace(/[^A-Z0-9]/g, '');
  function trabajoEnDia(d) {
    if (!d) return false;
    if (HB.NUMERICOS.some(c => (d[c.k] || 0) > 0)) return true;
    return !!(d.faena && !HB.CODIGOS_NO_TRABAJO.includes(d.faena));
  }

  // desde/hasta deben estar dentro de las fechas del Daily (lo valida el panel).
  function comparar(daily, registros, trabajadores, desde, hasta) {
    const fechas = HB.diasEntre(desde, hasta);
    const regs = new Map();
    for (const r of registros) regs.set(r.rut + '|' + r.fecha, r);
    const nombres = new Map((trabajadores || []).map(t => [t.rut, t]));
    const enDaily = new Map(daily.personas.map(p => [p.rut, p]));
    const ruts = new Set([...enDaily.keys(), ...registros.map(r => r.rut)]);

    const filasDif = [], resumen = [];
    const comparables = HB.NUMERICOS.filter(c => !daily.conceptos || daily.conceptos.includes(c.k));
    for (const rut of ruts) {
      const p = enDaily.get(rut);
      const t = nombres.get(rut);
      const nombre = (p && p.nombre) || (t && t.nombre) || rut;
      const res = {
        rut, nombre, cargo: (p && p.cargo) || (t && t.cargo) || '', enDaily: !!p, enApp: !!t,
        diasConTrabajo: 0, diasAnotados: 0, sinRegistro: 0, nDif: 0, tot: {}, dias: {}
      };
      HB.NUMERICOS.forEach(c => { res.tot[c.k] = { daily: 0, app: 0 }; });
      for (const f of fechas) {
        const d = p ? (p.dias[f] || {}) : null;
        const r = regs.get(rut + '|' + f) || null;
        const celda = { fecha: f, daily: d, app: r, difs: [] };
        if (d && trabajoEnDia(d)) res.diasConTrabajo++;
        if (r) res.diasAnotados++;
        if (d) HB.NUMERICOS.forEach(c => { res.tot[c.k].daily += d[c.k] || 0; });
        if (r) HB.NUMERICOS.forEach(c => { res.tot[c.k].app += HB.num(r[c.k]); });

        if (!r) {
          if (d && trabajoEnDia(d)) {
            res.sinRegistro++;
            celda.difs.push('SIN_REGISTRO');
            filasDif.push({ rut, nombre, fecha: f, concepto: '—', daily: resumenDia(d), app: '', dif: null, tipo: 'SIN_REGISTRO' });
          }
        } else if (!p) {
          celda.difs.push('NO_EN_DAILY'); res.nDif++;
          filasDif.push({ rut, nombre, fecha: f, concepto: '—', daily: '', app: resumenDia(r), dif: null, tipo: 'NO_EN_DAILY', n_cambios: r.n_cambios });
        } else {
          const fd = HB.normalizarFaena(d.faena), fa = HB.normalizarFaena(r.faena);
          if ((fd || fa) && claveFaena(fd) !== claveFaena(fa)) {
            celda.difs.push('faena'); res.nDif++;
            filasDif.push({ rut, nombre, fecha: f, concepto: 'Faena / código', k: 'faena', daily: fd || '(vacío)', app: fa || '(vacío)', dif: null, tipo: 'FAENA', n_cambios: r.n_cambios, obs: r.obs });
          }
          for (const c of comparables) {
            const dv = Math.round((d[c.k] || 0) * 10) / 10, av = HB.num(r[c.k]); // la app guarda con 1 decimal
            if (Math.abs(dv - av) < 0.05) continue;
            celda.difs.push(c.k); res.nDif++;
            filasDif.push({ rut, nombre, fecha: f, concepto: c.nombre, k: c.k, daily: dv, app: av, dif: Math.round((av - dv) * 10) / 10, tipo: av > dv ? 'MAS' : 'MENOS', n_cambios: r.n_cambios, obs: r.obs });
          }
        }
        res.dias[f] = celda;
      }
      if (!p) res.estado = 'NO_EN_DAILY';
      else if (!t) res.estado = 'SIN_CUENTA';
      else if (res.diasAnotados === 0) res.estado = res.diasConTrabajo === 0 ? 'SIN_TRABAJO' : 'SIN_ANOTAR';
      else if (res.nDif > 0) res.estado = 'DIFERENCIAS';
      else res.estado = res.sinRegistro > 0 ? 'INCOMPLETO' : 'CUADRA';
      resumen.push(res);
    }
    resumen.sort((a, b) => a.nombre.localeCompare(b.nombre) || a.rut.localeCompare(b.rut));
    filasDif.sort((a, b) => a.nombre.localeCompare(b.nombre) || a.rut.localeCompare(b.rut) || a.fecha.localeCompare(b.fecha));
    return { desde, hasta, fechas, resumen, filas: filasDif, conceptos: comparables.map(c => c.k) };
  }
  function resumenDia(d) {
    const partes = [];
    if (d.faena) partes.push(d.faena);
    HB.NUMERICOS.forEach(c => { const v = HB.num(d[c.k]); if (v) partes.push(`${c.corto} ${HB.fmtNum(v)}`); });
    return partes.join(' · ');
  }

  window.HB_DAILY = { leerDaily, comparar, TIPOS, trabajoEnDia, resumenDia };
})();
