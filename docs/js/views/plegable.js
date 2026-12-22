// Bloque plegable de Historial y Core. Su contenido se arma recién al abrirlo: un día
// tiene miles de apuestas y casi todos los bloques se quedan cerrados, así que armarlos
// todos hacía lento cada toque de un filtro.
import { h } from '../util.js';

// Lo que se abre o se cierra se recuerda mientras la página está abierta (state.folds); si
// no, `open` de fábrica. body: función que devuelve el contenido (o el contenido ya hecho).
export function lazyFold(app, id, { open = false, cls = '', summary, body }) {
  const isOpen = app.state.folds.get(id) ?? open;
  const head = h('summary', {}, summary);
  const el = h('details', { class: `fold ${cls}`.trim(), open: isOpen }, head);
  let built = false;
  el.build = () => {
    if (built) return;
    built = true;
    el.append(...[typeof body === 'function' ? body() : body].flat(Infinity).filter((x) => x != null && x !== false));
  };
  if (isOpen) el.build();
  // Antes de abrirse (el evento "toggle" llega después de pintar el bloque vacío).
  head.addEventListener('click', el.build);
  el.addEventListener('toggle', () => {
    if (el.open) el.build();
    app.state.folds.set(id, el.open);
  });
  return el;
}

// Abre todos los bloques de `root`, también los que aparecen al armar los de afuera.
export function openAll(root) {
  for (const el of root.querySelectorAll('details.fold')) {
    el.build?.();
    el.open = true;
  }
  const rest = [...root.querySelectorAll('details.fold')].filter((el) => !el.open);
  if (rest.length) openAll(root);
}

// "Desplegar todo" y "Plegar todo" de los bloques del contenedor más cercano (selector).
export const foldAllBar = (container) =>
  h(
    'div',
    { class: 'toolbar fold-all' },
    h('button', { class: 'btn small', onclick: (e) => openAll(e.currentTarget.closest(container)) }, '▾ Desplegar todo'),
    h(
      'button',
      {
        class: 'btn small ghost',
        onclick: (e) => {
          for (const el of e.currentTarget.closest(container).querySelectorAll('details.fold')) el.open = false;
        },
      },
      '▸ Plegar todo',
    ),
  );
