// Si el servidor no contesta a tiempo, se corta la espera con un error claro
// en vez de dejar la app colgada (por ejemplo, si el servidor está en pausa).
export function conTiempo(promesa, ms = 8000) {
  let reloj;
  return Promise.race([
    promesa,
    new Promise((_, rechazar) => {
      reloj = setTimeout(() => {
        const e = new Error('No se pudo conectar con el servidor. Revisá internet y probá de nuevo.');
        e.sinInternet = true;
        rechazar(e);
      }, ms);
    }),
  ]).finally(() => clearTimeout(reloj));
}
