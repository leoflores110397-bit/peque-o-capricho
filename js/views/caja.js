import { api } from '../api/index.js';
import { pendientes } from '../estado.js';
import { resumenDia, cuentaCaja, totalesMovimientos, textoDiferencia, pesos, leerNumero, fechaLocal, fechaLarga, horaLocal } from '../calculos.js';
import { $, aviso, avisoError, confirmar, ocupado, campoPesos, esc, hoja } from '../ui.js';

export async function render(raiz) {
  const hoy = fechaLocal();
  raiz.innerHTML = `<div class="cargando-pantalla"><span class="girando"></span></div>`;
  const [caja, ventas, movimientos] = await Promise.all([
    api.caja(hoy), api.ventasDelDia(hoy), api.movimientosCaja(hoy).catch(() => null),
  ]);
  // null = el servidor todavía no tiene esta función: la caja anda igual, sin retiros
  const conMovimientos = Array.isArray(movimientos);
  const { ingresos, retiros } = totalesMovimientos(movimientos);
  const efectivoSinSubir = pendientes().filter((v) => v.medio === 'efectivo').reduce((s, v) => s + v.monto, 0);
  const r = resumenDia(ventas);
  const efectivo = r.efectivo + efectivoSinSubir;

  const cabeza = `<h1 class="titulo-pantalla">Caja <small>${esc(fechaLarga(hoy))}</small></h1>`;

  // 1) Caja sin abrir
  if (!caja) {
    raiz.innerHTML = `${cabeza}
      <form class="tarjeta" id="abrir">
        <p class="texto-grande">¿Con cuánta plata en efectivo empezás el día?</p>
        <label class="campo">
          <span class="etiqueta">Efectivo inicial</span>
          <div class="campo-plata"><span aria-hidden="true">$</span><input id="apertura" inputmode="numeric" placeholder="0" aria-label="Efectivo inicial en pesos"></div>
        </label>
        <button class="btn btn-grande btn-principal" type="submit">Abrir caja</button>
      </form>`;
    campoPesos($('#apertura', raiz));
    $('#abrir', raiz).onsubmit = (e) => {
      e.preventDefault();
      ocupado(e.submitter || $('button', e.target), async () => {
        try {
          await api.abrirCaja(leerNumero($('#apertura', raiz).value));
          aviso('Caja abierta ✓');
          render(raiz);
        } catch (err) { avisoError(err); }
      });
    };
    return;
  }

  const { esperado } = cuentaCaja(caja.apertura, efectivo, null, ingresos, retiros);

  // 2) Caja cerrada
  if (caja.estado === 'cerrada') {
    const dif = Number(caja.diferencia);
    raiz.innerHTML = `${cabeza}
      <section class="tarjeta tarjeta-cerrada">
        <div class="sello">🔒 Caja cerrada${caja.cerrada_en ? ` a las ${horaLocal(caja.cerrada_en)}` : ''}</div>
        <dl class="filas">
          <div><dt>Efectivo inicial</dt><dd>${pesos(caja.apertura)}</dd></div>
          <div><dt>Efectivo vendido</dt><dd>${pesos(caja.efectivo_ventas)}</dd></div>
          ${Number(caja.ingresos) ? `<div><dt>Se puso en la caja</dt><dd>+ ${pesos(caja.ingresos)}</dd></div>` : ''}
          ${Number(caja.retiros) ? `<div><dt>Se sacó de la caja</dt><dd>− ${pesos(caja.retiros)}</dd></div>` : ''}
          <div class="fila-fuerte"><dt>Tendría que haber</dt><dd>${pesos(caja.efectivo_esperado)}</dd></div>
          <div><dt>Contaste</dt><dd>${pesos(caja.efectivo_contado)}</dd></div>
        </dl>
        <div class="diferencia ${claseDif(dif)}">${esc(textoDiferencia(dif))}</div>
        ${caja.nota ? `<p class="nota">Nota: ${esc(caja.nota)}</p>` : ''}
      </section>
      ${conMovimientos && movimientos.some((m) => !m.borrado) ? listaMovimientos(movimientos, false) : ''}
      ${resumenMedios(r)}
      <button type="button" class="btn btn-grande btn-suave" id="reabrir">Reabrir caja</button>`;
    $('#reabrir', raiz).onclick = async (e) => {
      const ok = await confirmar({ titulo: '¿Reabrir la caja?', texto: 'Vas a poder seguir vendiendo y anular ventas. Después la cerrás de nuevo.', si: 'Sí, reabrir' });
      if (!ok) return;
      ocupado(e.target, async () => {
        try { await api.reabrirCaja(); aviso('Caja reabierta'); render(raiz); } catch (err) { avisoError(err); }
      });
    };
    return;
  }

  // 3) Caja abierta
  raiz.innerHTML = `${cabeza}
    <section class="tarjeta">
      <div class="sello sello-abierta">🟢 Caja abierta${caja.abierta_en ? ` desde las ${horaLocal(caja.abierta_en)}` : ''}</div>
      <dl class="filas">
        <div><dt>Efectivo inicial</dt><dd>${pesos(caja.apertura)}</dd></div>
        <div><dt>Efectivo vendido</dt><dd>${pesos(efectivo)}</dd></div>
        ${ingresos ? `<div><dt>Se puso en la caja</dt><dd>+ ${pesos(ingresos)}</dd></div>` : ''}
        ${retiros ? `<div><dt>Se sacó de la caja</dt><dd>− ${pesos(retiros)}</dd></div>` : ''}
        <div class="fila-fuerte"><dt>Tendría que haber</dt><dd>${pesos(esperado)}</dd></div>
      </dl>
      <button type="button" class="btn btn-chico btn-suave" id="cambiar-apertura">Corregir efectivo inicial</button>
    </section>
    ${conMovimientos ? `
      <div class="botones-caja">
        <button type="button" class="btn btn-grande btn-suave" data-mover="retiro">➖ Sacar plata</button>
        <button type="button" class="btn btn-grande btn-suave" data-mover="ingreso">➕ Poner plata</button>
      </div>
      ${movimientos.some((m) => !m.borrado) ? listaMovimientos(movimientos, true) : ''}` : ''}
    ${resumenMedios(r)}
    <form class="tarjeta" id="cerrar">
      <h2 class="titulo-seccion">Cierre de caja</h2>
      <label class="campo">
        <span class="etiqueta">Contá el efectivo. ¿Cuánto hay?</span>
        <div class="campo-plata"><span aria-hidden="true">$</span><input id="contado" inputmode="numeric" placeholder="0" aria-label="Efectivo contado en pesos"></div>
      </label>
      <div class="diferencia" id="dif" aria-live="polite"></div>
      <label class="campo">
        <span class="etiqueta">Nota <small>(si querés)</small></span>
        <input id="nota" class="input" placeholder="${conMovimientos ? 'Ej: el lunes falta pagar la luz' : 'Ej: saqué $5.000 para mercadería'}">
      </label>
      <button class="btn btn-grande btn-principal" type="submit">Cerrar caja</button>
    </form>`;

  const inContado = $('#contado', raiz);
  campoPesos(inContado, () => {
    const vacio = inContado.value.trim() === '';
    const { diferencia } = cuentaCaja(caja.apertura, efectivo, vacio ? '' : leerNumero(inContado.value), ingresos, retiros);
    const el = $('#dif', raiz);
    el.className = `diferencia ${vacio ? '' : claseDif(diferencia)}`;
    el.textContent = vacio ? '' : textoDiferencia(diferencia);
  });

  $('#cambiar-apertura', raiz).onclick = () => {
    hoja('Corregir efectivo inicial', `
      <form id="form-apertura">
        <label class="campo"><span class="etiqueta">¿Con cuánto efectivo empezaste?</span>
          <div class="campo-plata"><span aria-hidden="true">$</span>
            <input id="nueva-apertura" inputmode="numeric" value="${new Intl.NumberFormat('es-AR').format(caja.apertura)}" aria-label="Efectivo inicial en pesos"></div>
        </label>
        <button type="submit" class="btn btn-grande btn-principal">Guardar</button>
      </form>`, {
      alAbrir(cuerpo, cerrar) {
        campoPesos($('#nueva-apertura', cuerpo));
        $('#form-apertura', cuerpo).onsubmit = (e) => {
          e.preventDefault();
          ocupado($('button', e.target), async () => {
            try {
              await api.abrirCaja(leerNumero($('#nueva-apertura', cuerpo).value));
              aviso('Efectivo inicial corregido ✓');
              cerrar();
              render(raiz);
            } catch (err) { avisoError(err); }
          });
        };
      },
    });
  };

  // onclick (no addEventListener): al volver a dibujar la caja no se duplica
  raiz.onclick = async (e) => {
    const mover = e.target.closest('[data-mover]');
    if (mover) { formularioMovimiento(mover.dataset.mover, () => render(raiz)); return; }
    const borrar = e.target.closest('[data-borrar-mov]');
    if (!borrar) return;
    const m = movimientos.find((x) => x.id === borrar.dataset.borrarMov);
    const ok = await confirmar({
      titulo: '¿Borrar este movimiento?',
      texto: `${m.tipo === 'retiro' ? 'Se sacó' : 'Se puso'} <strong>${pesos(m.monto)}</strong> · ${esc(m.motivo)}. Usalo solo si se cargó por error.`,
      si: 'Sí, borrar', no: 'No, dejarlo', peligro: true,
    });
    if (!ok) return;
    try { await api.borrarMovimientoCaja(m.id); aviso('Movimiento borrado'); render(raiz); } catch (err) { avisoError(err); }
  };

  $('#cerrar', raiz).onsubmit = async (e) => {
    e.preventDefault();
    if (inContado.value.trim() === '') { aviso('Poné cuánto efectivo contaste', { tipo: 'error' }); inContado.focus(); return; }
    if (pendientes().length) {
      aviso('Hay ventas sin subir. Esperá a tener internet para cerrar la caja.', { tipo: 'error' });
      return;
    }
    const contado = leerNumero(inContado.value);
    const { diferencia } = cuentaCaja(caja.apertura, efectivo, contado, ingresos, retiros);
    const ok = await confirmar({
      titulo: '¿Cerrar la caja?',
      texto: `Contaste <strong>${pesos(contado)}</strong>. ${esc(textoDiferencia(diferencia))}.`,
      si: 'Sí, cerrar caja',
    });
    if (!ok) return;
    ocupado(e.submitter || $('button[type=submit]', e.target), async () => {
      try {
        await api.cerrarCaja(contado, $('#nota', raiz).value.trim());
        aviso('Caja cerrada ✓');
        render(raiz);
      } catch (err) { avisoError(err); }
    });
  };
}

const MOTIVOS = {
  retiro: ['Pago a proveedor', 'Retiro de la dueña', 'Gastos del local', 'Otro'],
  ingreso: ['Cambio', 'Otro'],
};

function formularioMovimiento(tipo, alGuardar) {
  const sacar = tipo === 'retiro';
  let motivo = MOTIVOS[tipo][0];
  hoja(sacar ? 'Sacar plata de la caja' : 'Poner plata en la caja', `
    <form id="form-mov" novalidate>
      <label class="campo"><span class="etiqueta">¿Cuánto?</span>
        <div class="campo-plata"><span aria-hidden="true">$</span>
          <input id="mov-monto" inputmode="numeric" placeholder="0" aria-label="Monto en pesos"></div>
      </label>
      <div class="campo"><span class="etiqueta">¿Para qué?</span>
        <div class="chips" id="mov-motivos">
          ${MOTIVOS[tipo].map((m) => `<button type="button" class="chip" data-motivo="${esc(m)}">${esc(m)}</button>`).join('')}
        </div>
      </div>
      <label class="campo"><span class="etiqueta">Detalle <small>(si querés)</small></span>
        <input id="mov-detalle" class="input" placeholder="${sacar ? 'Ej: proveedor de ojotas' : 'Ej: monedas para cambio'}"></label>
      <button type="submit" class="btn btn-grande btn-principal">${sacar ? 'Sacar de la caja' : 'Poner en la caja'}</button>
    </form>`, {
    alAbrir(cuerpo, cerrar) {
      const form = $('#form-mov', cuerpo);
      const pintar = () => form.querySelectorAll('[data-motivo]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.motivo === motivo));
      campoPesos($('#mov-monto', form));
      $('#mov-motivos', form).addEventListener('click', (e) => {
        const b = e.target.closest('[data-motivo]');
        if (b) { motivo = b.dataset.motivo; pintar(); }
      });
      form.onsubmit = (e) => {
        e.preventDefault();
        const monto = leerNumero($('#mov-monto', form).value);
        if (!(monto > 0)) { aviso('Poné cuánta plata', { tipo: 'error' }); $('#mov-monto', form).focus(); return; }
        ocupado($('button[type=submit]', form), async () => {
          try {
            await api.moverCaja(tipo, monto, motivo, $('#mov-detalle', form).value.trim());
            aviso(sacar ? `Se sacaron ${pesos(monto)} de la caja ✓` : `Se pusieron ${pesos(monto)} en la caja ✓`);
            cerrar();
            alGuardar();
          } catch (err) { avisoError(err); }
        });
      };
      pintar();
      $('#mov-monto', form).focus();
    },
  });
}

function listaMovimientos(movimientos, sePuedeBorrar) {
  const visibles = movimientos.filter((m) => !m.borrado);
  return `
    <section class="tarjeta">
      <h2 class="titulo-seccion">Plata que se sacó o se puso</h2>
      <ul class="lista-movimientos" role="list">
        ${visibles.map((m) => `
          <li class="movimiento">
            <span class="venta-hora">${horaLocal(m.creado_en)}</span>
            <span class="venta-texto">
              <strong>${esc(m.motivo)}</strong>
              <small>${esc([m.detalle, m.hecho_por ? `hizo ${String(m.hecho_por).split(' ')[0]}` : ''].filter(Boolean).join(' · '))}</small>
            </span>
            <span class="venta-monto ${m.tipo === 'retiro' ? 'mov-retiro' : 'mov-ingreso'}">${m.tipo === 'retiro' ? '−' : '+'} ${pesos(m.monto)}</span>
            ${sePuedeBorrar ? `<button type="button" class="btn-cerrar" data-borrar-mov="${m.id}" aria-label="Borrar movimiento">✕</button>` : ''}
          </li>`).join('')}
      </ul>
    </section>`;
}

function claseDif(d) {
  if (d === null || d === undefined || Number.isNaN(d)) return '';
  if (Math.abs(d) < 0.01) return 'dif-justo';
  return d > 0 ? 'dif-sobra' : 'dif-falta';
}

function resumenMedios(r) {
  const tarjetas = r.porMedio.debito_mercadopago + r.porMedio.debito_getnet + r.porMedio.credito_mercadopago + r.porMedio.credito_getnet;
  return `
    <section class="tarjeta">
      <h2 class="titulo-seccion">Lo vendido hoy</h2>
      <dl class="filas">
        <div><dt>Efectivo</dt><dd>${pesos(r.porMedio.efectivo)}</dd></div>
        <div><dt>Transferencia</dt><dd>${pesos(r.porMedio.transferencia)}</dd></div>
        <div><dt>QR</dt><dd>${pesos(r.porMedio.qr)}</dd></div>
        <div><dt>Tarjetas</dt><dd>${pesos(tarjetas)}</dd></div>
        <div class="fila-fuerte"><dt>Total</dt><dd>${pesos(r.total)}</dd></div>
      </dl>
    </section>`;
}
