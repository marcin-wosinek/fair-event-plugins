const params = new URLSearchParams(location.search);
const stage = ['2', '3'].includes(params.get('fase')) ? params.get('fase') : '1';
const photos = {
  original: ['movimiento.jpg', 'Un grupo comparte una práctica de movimiento al aire libre'],
  grove: ['movimiento-parejas.jpg', 'Personas practicando movimiento en parejas en un olivar'],
  coast: ['movimiento-costa.jpg', 'Un grupo se mueve en círculo en una colina junto al mar'],
};
const photoChoice = document.querySelector('#photo');
const requestedPhoto = params.get('imagen');
photoChoice.value = Object.hasOwn(photos, requestedPhoto) ? requestedPhoto : 'original';
const empty = stage !== '1' && params.get('agenda') === 'sin-fechas';
const route = params.get('vista');
const activities = [
  ['yoga', 'Yoga', 'Una práctica para explorar la respiración y el movimiento a tu ritmo.'],
  ['danza', 'Danza', 'Una invitación a explorar el movimiento y compartirlo en grupo.'],
  ['naturaleza', 'Movimiento en la naturaleza', 'Encuentros que ponen el cuerpo en relación con el entorno.'],
];
const activity = stage === '3' && activities.find(([slug]) => slug === route);
const eventPage = stage !== '1' && !empty && route === 'encuentro';
const content = document.querySelector('#content');
const photoParameter = photoChoice.value === 'original' ? '' : '&imagen=' + photoChoice.value;
const home = '?fase=' + stage + photoParameter + (empty ? '&agenda=sin-fechas' : '');
for (const stageLink of document.querySelectorAll('[data-stage]')) {
  stageLink.href = '?fase=' + stageLink.dataset.stage + photoParameter;
}
photoChoice.addEventListener('change', () => {
  params.set('imagen', photoChoice.value);
  location.search = params.toString();
});

function addTemplate(id, parent = content) {
  parent.append(document.getElementById(id).content.cloneNode(true));
}

function addSection(markup) {
  content.insertAdjacentHTML('beforeend', markup);
}

document.querySelector('[data-stage="' + stage + '"]').setAttribute('aria-current', 'page');
document.querySelector('#home-link').href = home;

const nav = document.querySelector('#site-nav');
const links = [['nosotros', 'Sobre nosotros']];
if (stage === '3') links.push(['actividades', 'Actividades']);
if (stage !== '1') links.push(['encuentros', 'Encuentros']);
links.push(['contacto', 'Contacto']);
for (const [anchor, label] of links) {
  const link = document.createElement('a');
  link.href = (activity || eventPage ? home : '') + '#' + anchor;
  link.textContent = label;
  nav.append(link);
}

const checkbox = document.querySelector('#empty');
document.querySelector('#state-control').hidden = stage === '1';
checkbox.checked = empty;
checkbox.addEventListener('change', () => {
  location.href = '?fase=' + stage + photoParameter + (checkbox.checked ? '&agenda=sin-fechas' : '') + '#encuentros';
});

if (eventPage) {
  addSection(`
    <article class="frame detail">
      <a href="${home}#encuentros">Volver a encuentros</a>
      <h1>Movimiento al aire libre</h1>
      <p class="pill">Ejemplo de encuentro</p>
      <p>Una sesión compartida de movimiento y exploración del entorno.</p>
      <dl class="details-list">
        <dt>Fecha y hora</dt><dd>Pendientes de confirmar</dd>
        <dt>Lugar</dt><dd>Pendiente de confirmar</dd>
        <dt>Inscripción</dt><dd>Pendiente de confirmar</dd>
      </dl>
      <a class="button" href="#contacto">Contacto</a>
    </article>`);
} else if (activity) {
  const [, title, description] = activity;
  addSection(`
    <article class="frame detail">
      <a href="${home}#actividades">Volver a actividades</a>
      <h1>${title}</h1>
      <p class="pill">Ejemplo de actividad</p>
      <p>${description}</p>
      <a class="button" href="${home}#encuentros">Ver encuentros</a>
    </article>`);
} else {
  addTemplate('hero');
  const [imageFile, description] = photos[photoChoice.value];
  const heroPhoto = content.querySelector('.hero-art img');
  heroPhoto.src = 'assets/' + imageFile;
  heroPhoto.alt = description;
  if (stage !== '1') {
    const action = content.querySelector('.hero-action');
    action.href = stage === '3' ? '#actividades' : '#encuentros';
    action.textContent = stage === '3' ? 'Explorar actividades' : 'Ver encuentros';
  }
  if (stage === '3') {
    const cards = activities.map(([slug, title, description]) => `
      <article><h3>${title}</h3><p>${description}</p>
      <a class="text-link" href="${home}&vista=${slug}">Ver actividad</a></article>`).join('');
    addSection(`<section class="frame activities" id="actividades">
      <h2>Actividades</h2><p>Propuesta de categorías para el programa.</p>
      <div class="activity-links">${cards}</div>
    </section>`);
  }
  if (stage !== '1') {
    addSection(`<section class="agenda" id="encuentros">
      <div class="frame agenda-inner">
        <div><h2>Próximos encuentros</h2><p>Un espacio para compartir tiempo y movimiento.</p></div>
        <div id="agenda-content"></div>
      </div>
    </section>`);
    const agenda = document.querySelector('#agenda-content');
    if (empty) {
      agenda.innerHTML = '<div class="event-card"><h3>Pronto habrá nuevas fechas</h3><p>Estamos preparando los próximos encuentros.</p><a class="text-link" href="#contacto">Contacto</a></div>';
    } else {
      addTemplate('event-card', agenda);
      agenda.querySelector('.event-link').href = home + '&vista=encuentro';
    }
  }
  addTemplate('about');
}

addTemplate('contact');

if (location.hash) {
  requestAnimationFrame(() => document.getElementById(location.hash.slice(1))?.scrollIntoView());
}
