import { CONTENT } from './content.js';
import { getInvitation, getRsvp, saveRsvp } from './api.js';
import { buildEnvelope } from './envelope.js';

const OPTIONS = {
  dag: [
    ['beide', 'Dag & avond'],
    ['dag', 'Alleen overdag'],
    ['avond', 'Alleen avond'],
    ['nee', 'Helaas niet'],
  ],
  avond: [
    ['avond', 'Ik ben erbij'],
    ['nee', 'Helaas niet'],
  ],
};

const SUMMARY_LABELS = { beide: 'Dag & avond', dag: 'Overdag', avond: 'Avond', nee: 'Kan helaas niet' };

const $ = (selector, root = document) => root.querySelector(selector);

const escapeHtml = (value = '') =>
  String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function joinNames(names) {
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} & ${names.at(-1)}` : names[0];
}

// Vervangt {jij}, {wilt}, {mag} en {bent} door enkelvoud of meervoud.
function personalize(text, plural) {
  const words = plural
    ? { jij: 'jullie', wilt: 'willen', mag: 'mogen', bent: 'zijn' }
    : { jij: 'jij', wilt: 'wilt', mag: 'mag', bent: 'bent' };
  return text.replace(/\{(\w+)\}/g, (match, key) => words[key] ?? match);
}

// Van elke foto staan lichte versies in assets/w (480 en 960 breed); de browser kiest wat past bij het scherm.
// Bestaat zo'n versie niet (een net toegevoegde foto), dan valt de site terug op het origineel.
function picture(src, { alt = '', sizes = '100vw', style = '', widths = [480, 960], eager = false } = {}) {
  const base = src.replace('assets/', 'assets/w/').replace(/\.\w+$/, '');
  const srcset = widths.map((w) => `${base}-${w}.webp ${w}w`).join(', ');
  return `<img src="${base}-960.webp" srcset="${srcset}" sizes="${sizes}" alt="${escapeHtml(alt)}"${eager ? '' : ' loading="lazy"'} decoding="async"${style ? ` style="${style}"` : ''} draggable="false" onerror="this.onerror=null;this.removeAttribute('srcset');this.src='${src}'">`;
}

// De tijd van nu. Met ?nu=2027-06-25T16:30 in de link bekijk je de site alsof het dat moment is.
const pretend = Date.parse(`${new URLSearchParams(location.search).get('nu') ?? ''}${CONTENT.utcOffset}`);
const shift = Number.isNaN(pretend) ? 0 : pretend - Date.now();
const now = () => Date.now() + shift;

// Een tijd uit het programma als moment op de trouwdag (24:00 is middernacht aan het eind van de dag).
const moment = (time) => {
  const [h, m] = time.split(':').map(Number);
  return Date.parse(`${CONTENT.date}T00:00:00${CONTENT.utcOffset}`) + (h * 60 + m) * 60_000;
};

// Na de reactiedatum past de site zich aan: reageren kan nog, een gegeven antwoord wijzigen niet meer.
const deadlinePassed = () => {
  const months = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
  const [day, month, year] = CONTENT.rsvpDeadline.split(' ');
  return now() > new Date(year, months.indexOf(month), Number(day) + 1).getTime();
};

/* ---------- Start ---------- */

// Een code bestaat alleen uit letters en cijfers. Zo werkt een link ook als er per ongeluk
// een punt, spatie of haakje achter is blijven hangen.
const cleanCode = (value) => (value ?? '').replace(/[^a-z0-9]/gi, '');

const LOAD_ERROR = 'De uitnodiging kon even niet geladen worden. Controleer je internetverbinding en probeer het opnieuw.';

async function init() {
  window.appStarted = true; // voor het vangnet in index.html
  $('#load-problem').hidden = true;

  const params = new URLSearchParams(location.search);
  const code = cleanCode(params.get('c') || params.get('code'));
  const loading = code ? getInvitation(code) : Promise.resolve(null);

  // De envelop wordt al opgebouwd terwijl de uitnodiging laadt; de naam komt erbij zodra die er is.
  setupEnvelope(loading.catch(() => null));

  let invitation = null;
  let loadFailed = false;
  try {
    invitation = await loading;
  } catch {
    loadFailed = true;
  }

  if (invitation) {
    showInvitation(invitation);
  } else {
    showCodeForm(
      loadFailed
        ? LOAD_ERROR
        : code
          ? 'Deze code kennen we helaas niet. Controleer de link in je bericht.'
          : '',
    );
  }
}

// Het envelop opent eenmalig per bezoek; daarna gaan gasten direct naar de uitnodiging.
async function setupEnvelope(invitationLoading) {
  const envelope = $('#envelope');
  if (!envelope) return document.body.classList.remove('is-sealed'); // het vangnet heeft hem al weggehaald
  // Achter een dichte envelop is de pagina ook met toetsenbord en schermlezer nog niet bereikbaar.
  const behind = [$('.hero'), $('#invitation')];
  const unseal = () => {
    document.body.classList.remove('is-sealed');
    behind.forEach((el) => (el.inert = false));
    $('meta[name="theme-color"]').content = '#f7f2ea';
  };
  const remove = () => {
    envelope.remove();
    unseal();
  };

  let opened = false;
  try {
    opened = sessionStorage.getItem('envelope-opened') === '1';
  } catch {}
  if (opened) return remove();
  behind.forEach((el) => (el.inert = true));

  invitationLoading.then((invitation) => {
    if (!invitation) return;
    const name = $('#envelope-name');
    name.textContent = `voor ${invitation.greeting || joinNames(invitation.guests)}`;
    name.classList.toggle('is-long', name.textContent.length > 34);
  });

  // Lukt het opbouwen niet (of duurt het te lang), dan gaat de gast zonder envelop door naar de uitnodiging.
  let light;
  try {
    const tooSlow = new Promise((_, reject) => setTimeout(() => reject(new Error('envelop te traag')), 10000));
    light = await Promise.race([buildEnvelope($('#env-stage'), 'assets/envelop-strand.png'), tooSlow]);
  } catch {
    return remove();
  }
  envelope.classList.add('ready'); // nu pas "Tik op het zegel" tonen

  const music = prepareMusic('assets/strand-feestje.m4a');
  const timers = [];
  const later = (action, ms) => timers.push(setTimeout(action, ms));
  let endFlight = () => {}; // ruimt de vliegende namen op als de opening wordt overgeslagen

  // Wie de opening al eens heeft gezien, kan meteen door; tijdens het openen kan iedereen overslaan.
  const skipButton = $('#env-skip');
  const remember = (key, storage) => {
    try {
      storage.setItem(key, '1');
    } catch {}
  };
  let seenBefore = false;
  try {
    seenBefore = localStorage.getItem('envelope-seen') === '1';
  } catch {}
  skipButton.hidden = !seenBefore;
  skipButton.addEventListener('click', () => {
    timers.forEach(clearTimeout);
    light.stop();
    music.stop();
    endFlight();
    remember('envelope-opened', sessionStorage);
    remove();
  });

  const open = () => {
    music.play();
    // zonlicht over folie en zegel → zegel breekt → kleppen open → zee met namen → namen vliegen naar de site
    const step = (className, ms) => later(() => envelope.classList.add(className), ms);
    envelope.classList.add('lit');
    light.start();
    remember('envelope-opened', sessionStorage);
    remember('envelope-seen', localStorage);
    skipButton.textContent = 'Overslaan';
    skipButton.hidden = false;
    step('crack', 1450);
    step('open', 1800);
    step('names', 3100);
    later(() => fillWithSunset(1), 2900);
    // de zonsondergang met jullie namen blijft even rustig in beeld
    later(flyNames, 6800);
    // de zonsondergang zakt naar zijn plek onderin de hero; pas als hij daar precies ligt, verdwijnt de envelop
    step('settle', 6800);
    later(settleSunset, 6800);
    step('fade', 9400);
    later(unseal, 7800);
    later(() => {
      light.stop();
      remove();
    }, 10600);
  };

  // De camera gaat de envelop in: de zonsondergang vult daarna het hele scherm.
  const fillWithSunset = (extra) => {
    const scene = $('.env-scene');
    const inside = $('.env-inside');
    // maten zonder de transformatie van de scène: de stage zelf beweegt niet, offset* negeert transforms
    const sr = $('#env-stage').getBoundingClientRect();
    const scale = Math.max(innerWidth / inside.offsetWidth, innerHeight / inside.offsetHeight) * extra;
    const cx = inside.offsetLeft + inside.offsetWidth / 2;
    const cy = inside.offsetTop + inside.offsetHeight / 2;
    // de namen houden op elk scherm een prettige breedte, ook als de foto aan de zijkanten wegvalt
    const names = $('.env-inside-text .lettering');
    names.style.width = `${Math.min(innerWidth * 0.84, 560) / scale}px`;
    $('.env-inside-date').style.fontSize = `${12 / scale}px`;
    scene.style.transformOrigin = '0 0';
    scene.style.transform = `translate(${innerWidth / 2 - sr.left - cx * scale}px, ${innerHeight / 2 - sr.top - cy * scale}px) scale(${scale})`;
  };

  // Legt de zonsondergang uit de envelop exact over dezelfde foto in de hero.
  const settleSunset = () => {
    const scene = $('.env-scene');
    const inside = $('.env-inside');
    const from = $('img', inside);
    const to = $('.hero-sea img');
    const sr = $('#env-stage').getBoundingClientRect();
    const tr = to.getBoundingClientRect();
    // waar ligt de foto zelf binnen een vak met object-fit: cover?
    const cover = (img, width, height) => {
      const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
      const [px, py] = getComputedStyle(img).objectPosition.split(' ').map((v) => parseFloat(v) / 100);
      return { scale, x: (width - img.naturalWidth * scale) * px, y: (height - img.naturalHeight * scale) * py };
    };
    if (!from.naturalWidth || !to.naturalWidth) return;
    const a = cover(from, inside.offsetWidth, inside.offsetHeight);
    const b = cover(to, to.offsetWidth, to.offsetHeight);
    const k = b.scale / a.scale;
    // toon de foto nu zonder uitsnede, zodat hij ook aan de zijkanten precies aansluit
    Object.assign(from.style, {
      position: 'absolute',
      maxWidth: 'none',
      left: `${a.x}px`,
      top: `${a.y}px`,
      width: `${from.naturalWidth * a.scale}px`,
      height: `${from.naturalHeight * a.scale}px`,
    });
    scene.style.transform = `translate(${tr.left + b.x - sr.left - (inside.offsetLeft + a.x) * k}px, ${tr.top + b.y - sr.top - (inside.offsetTop + a.y) * k}px) scale(${k})`;
  };

  // De namen op de zonsondergang schuiven naar hun plek bovenaan de site en kleuren mee van wit naar inkt.
  const flyNames = () => {
    const from = $('.env-inside-text .lettering');
    const to = $('.hero-names');
    document.body.classList.add('names-handoff');
    const a = from.getBoundingClientRect();
    const b = to.getBoundingClientRect();
    const flight = document.createElement('span');
    flight.className = 'lettering names-flight';
    flight.setAttribute('aria-hidden', 'true');
    Object.assign(flight.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px` });
    document.body.append(flight);
    from.style.visibility = 'hidden';
    flight.getBoundingClientRect();
    flight.classList.add('land');
    Object.assign(flight.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px` });
    // het doel kan onderweg verschuiven (bijv. als de scrollbalk verschijnt); dan vliegen de namen mee
    let target = b;
    let follow = requestAnimationFrame(function track() {
      const now = to.getBoundingClientRect();
      if (Math.abs(now.left - target.left) + Math.abs(now.top - target.top) + Math.abs(now.width - target.width) > 0.5) {
        target = now;
        Object.assign(flight.style, { left: `${now.left}px`, top: `${now.top}px`, width: `${now.width}px` });
      }
      follow = requestAnimationFrame(track);
    });
    const land = () => {
      cancelAnimationFrame(follow);
      // eerst de echte namen tonen (zonder hun eigen intro-animatie), dan pas de vliegende kopie weg
      document.body.classList.add('names-landed');
      document.body.classList.remove('names-handoff');
      requestAnimationFrame(() => requestAnimationFrame(() => flight.remove()));
    };
    const landing = setTimeout(land, 2700);
    endFlight = () => {
      clearTimeout(landing);
      land();
    };
  };
  // ?envstate=lit,crack,open,names&envt=1.2 zet de envelop stil in die stand (om te testen en te vergelijken).
  const params = new URLSearchParams(location.search);
  const preview = params.get('envstate');
  if (preview) {
    envelope.classList.add('no-anim', ...preview.split(','));
    if (preview.includes('lit')) light.render(Number(params.get('envt') ?? 1.2));
    if (preview.includes('names')) fillWithSunset(1);
  }

  $('#seal').addEventListener('click', open, { once: true });
  envelope.addEventListener('click', (event) => {
    if (event.target !== $('#seal') && event.target !== skipButton && !envelope.classList.contains('lit')) $('#seal').click();
  });
}

// Strand bij zonsondergang met in de verte de riff van onze openingsdans: heel zacht bij het openen, daarna langzaam weg.
// Het zachte volume en de fades zitten in het bestand zelf. Zo kan het via een gewoon <audio>-element,
// dat op iPhones ook speelt als de telefoon op stil staat (Web Audio blijft dan stil).
function prepareMusic(src) {
  const audio = new Audio(src);
  audio.preload = 'auto';
  audio.setAttribute('playsinline', '');
  // Zolang het geluid speelt, staat er een knopje om het uit (of weer aan) te zetten.
  const button = $('#sound');
  const done = () => (button.hidden = true);
  audio.addEventListener('playing', () => (button.hidden = false));
  audio.addEventListener('ended', done);
  button.addEventListener('click', () => {
    audio.muted = !audio.muted;
    button.setAttribute('aria-pressed', String(!audio.muted));
  });
  return {
    play() {
      try {
        // nieuwere iPhones: geluid als mediaweergave behandelen, dus ook met de stille modus aan
        if (navigator.audioSession) navigator.audioSession.type = 'playback';
        audio.play().catch(() => {});
      } catch {
        // geen geluid is geen probleem; de opening werkt gewoon door
      }
    },
    stop() {
      audio.pause();
      done();
    },
  };
}

function showCodeForm(error) {
  const form = $('#code-form');
  form.hidden = false;
  $('#code-error').textContent = error;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const code = cleanCode($('#code-input').value);
    if (!code) return;
    let invitation;
    try {
      invitation = await getInvitation(code);
    } catch {
      $('#code-error').textContent = LOAD_ERROR;
      return;
    }
    if (!invitation) {
      $('#code-error').textContent = 'Deze code kennen we helaas niet. Controleer je uitnodiging.';
      return;
    }
    history.replaceState(null, '', `?c=${encodeURIComponent(invitation.code)}`);
    form.hidden = true;
    showInvitation(invitation);
  });
}

async function showInvitation(invitation) {
  const plural = invitation.guests.length > 1;
  const isDay = invitation.type === 'dag';
  const eveningStart = CONTENT.program.find((item) => !item.dagOnly).time;

  $('#greeting').textContent = `Lieve ${invitation.greeting || joinNames(invitation.guests)}`;
  if (!isDay) {
    $('.hero-lead').textContent = 'Wij gaan trouwen en geven een feest!';
    $('#hero-place').innerHTML = `<span>Strandclub Witsand</span> <span>vanaf ${eveningStart}</span>`;
  }
  $('#scroll-cue').hidden = false;

  const main = $('#invitation');
  main.innerHTML = renderSections(invitation, plural);
  main.hidden = false;

  startCountdown(isDay);
  followProgram();
  setupReveal();
  setupSun();
  setupDock();
  setupSwipe();
  setupViewer();
  setupCopy();

  loadRsvp(invitation);
}

// Haalt een eerder gegeven antwoord op. Lukt dat niet, dan tonen we geen leeg formulier
// (dat zou een eerder antwoord ongemerkt kunnen overschrijven) maar een melding met een knop om het opnieuw te proberen.
async function loadRsvp(invitation) {
  const card = $('#rsvp-card');
  card.innerHTML = '<p class="rsvp-status">Even geduld…</p>';
  try {
    const rsvp = await getRsvp(invitation.code);
    if (rsvp) {
      renderConfirmation(invitation, rsvp);
    } else {
      renderForm(invitation);
    }
  } catch {
    card.innerHTML = `
      <p class="rsvp-status">Het formulier kon niet geladen worden. Controleer je internetverbinding.</p>
      <button class="button" type="button" id="retry-rsvp">Probeer opnieuw</button>`;
    $('#retry-rsvp').addEventListener('click', () => loadRsvp(invitation));
  }
}

/* ---------- Secties ---------- */

// Gestileerde zon: een cirkel met fijne stralen eromheen, met de foto in het midden.
function sunPhotoHtml(src, focus) {
  return `
    <div class="photo-sun reveal">
      ${sunRays()}
      <figure class="photo-sun-disc">${picture(src, { alt: 'Maaike en Bas', sizes: '280px', style: `object-position:${focus.position};transform:scale(${focus.zoom ?? 1})` })}</figure>
    </div>`;
}

function sunRays() {
  const rays = Array.from({ length: 48 }, (_, i) => {
    const angle = (i / 48) * Math.PI * 2;
    const outer = i % 2 ? 86 : 95;
    const p = (r) => `${(Math.cos(angle) * r).toFixed(2)} ${(Math.sin(angle) * r).toFixed(2)}`;
    return `M${p(77)}L${p(outer)}`;
  }).join('');
  return `<svg class="sun-rays" viewBox="-100 -100 200 200" aria-hidden="true"><circle r="72" /><path d="${rays}" /></svg>`;
}

// Vraagt gasten onder de uitnodigingstekst om het RSVP-formulier onderaan in te vullen.
function rsvpPrompt(plural) {
  const deadline = escapeHtml(CONTENT.rsvpDeadline.replace(/\s\d{4}$/, '')); // "14 mei 2027" wordt "14 mei"
  // bewust geen link: gasten zien zo eerst de hele uitnodiging
  return plural
    ? `Laten jullie ons uiterlijk ${deadline} weten of jullie erbij zijn? Als jullie naar beneden scrollen, vinden jullie onderaan de RSVP.`
    : `Laat je ons uiterlijk ${deadline} weten of je erbij bent? Als je naar beneden scrollt, vind je onderaan de RSVP.`;
}

function renderSections(invitation, plural) {
  const isDay = invitation.type === 'dag';
  const program = CONTENT.program.filter((item) => isDay || !item.dagOnly);
  const { venue, dresscode } = CONTENT;

  return `
    <section class="count" id="aftellen" aria-labelledby="count-title">
      <div class="reveal">
        <p class="count-lead" id="count-title">Nog even geduld</p>
        <p class="count-days"><strong data-unit="days">0</strong><span>dagen</span></p>
        <p class="count-clock" aria-hidden="true"><b data-unit="hours">00</b> uur <b data-unit="minutes">00</b> min <b data-unit="seconds">00</b> sec</p>
      </div>
    </section>

    <section class="section" id="uitnodiging">
      <div class="section-inner">
        <div class="reveal">
          <p class="eyebrow">${isDay ? 'Uitnodiging' : 'Uitnodiging avondfeest'}</p>
          <h2 class="title">Wij zeggen <em>ja</em>!</h2>
          <p class="lead">${escapeHtml(personalize(CONTENT.intro[invitation.type], plural))}</p>
        </div>
        ${sunPhotoHtml(CONTENT.photos.portrait, CONTENT.photos.portraitFocus)}
        ${deadlinePassed() ? '' : `<p class="rsvp-prompt reveal">${rsvpPrompt(plural)}</p>`}
      </div>
    </section>

    ${renderProgram(program, isDay)}

    <section class="place" id="locatie">
      <figure class="place-photo reveal-photo">${picture(venue.photo, { alt: `Het strand bij ${venue.name}`, sizes: '(min-width: 900px) 50vw, 100vw' })}</figure>
      <div class="place-text reveal">
        <p class="eyebrow">Locatie</p>
        <h2 class="title">${escapeHtml(venue.name)}</h2>
        <address class="venue-address">${venue.address.map(escapeHtml).join('<br>')}</address>
        <div class="place-actions">
          <a class="button" href="${venue.mapsUrl}" target="_blank" rel="noopener">Route plannen</a>
          <button class="text-link" type="button" data-copy="${escapeHtml([venue.name, ...venue.address].join(', '))}">Kopieer adres</button>
          ${venue.siteUrl ? `<a class="text-link" href="${venue.siteUrl}" target="_blank" rel="noopener">${escapeHtml(venue.siteUrl.replace(/^https?:\/\/(www\.)?|\/$/g, ''))}</a>` : ''}
        </div>
      </div>
    </section>

    <section class="section section-tint" id="dresscode">
      <div class="relief relief-leaf" aria-hidden="true"></div>
      <div class="section-inner reveal">
        <p class="eyebrow">Dresscode</p>
        <h2 class="title"><em>${escapeHtml(dresscode.title)}</em></h2>
        <p class="lead">${escapeHtml(dresscode.text)}</p>
        ${
          dresscode.colors.length
            ? `<p class="swatches-label">${escapeHtml(dresscode.colorsLabel)}</p>
        <ul class="swatches" aria-label="${escapeHtml(dresscode.colorsLabel)}">
          ${dresscode.colors.map((color) => `<li style="--c:${color.hex}"><span>${escapeHtml(color.name)}</span></li>`).join('')}
        </ul>`
            : ''
        }
      </div>
    </section>

    <figure class="photo-wide reveal-photo">${picture(CONTENT.photos.landscape, { alt: 'Maaike en Bas op het strand', widths: [960, 2000] })}</figure>

    ${renderMoments()}

    <section class="section" id="info">
      <div class="section-inner reveal">
        <h2 class="title">Vragen</h2>
        <div class="faq">
          ${CONTENT.faq
            .filter((item) => !item.wacht)
            .map(
              (item) => `
            <details>
              <summary><h3>${escapeHtml(item.q)}</h3></summary>
              <p>${escapeHtml(item.a)}</p>
              ${item.links ? `<p class="faq-links">${item.links.map((l) => `<a href="${l.url}" target="_blank" rel="noopener">${escapeHtml(l.label)}</a>`).join('')}</p>` : ''}
            </details>`,
            )
            .join('')}
        </div>
      </div>
    </section>

    <section class="section section-tint" id="rsvp">
      <div class="section-inner reveal">
        <h2 class="title">${plural ? 'Vieren jullie met ons mee?' : 'Vier je met ons mee?'}</h2>
        <p class="lead" id="rsvp-lead">${deadlinePassed() ? 'De reactiedatum is voorbij, maar we horen het nog graag zo snel mogelijk.' : `Laat het ons uiterlijk ${CONTENT.rsvpDeadline} weten.`}</p>
      </div>
      <div class="rsvp-card" id="rsvp-card"></div>
    </section>

    <footer class="footer">
      <div class="relief relief-shell" aria-hidden="true"></div>
      <p class="footer-bye">Tot dan!</p>
      <p class="lettering" role="img" aria-label="${escapeHtml(CONTENT.couple)}"></p>
      <p class="eyebrow">25 · 06 · 2027</p>
      <a class="text-link" href="#top">Terug naar boven</a>
      <p class="credits">Strandgeluid: Beeld en Geluid (<a href="https://commons.wikimedia.org/wiki/File:De_branding_aan_het_strand_-_SoundCloud_-_Beeld_en_Geluid.ogg" target="_blank" rel="noopener">branding</a>, <a href="https://commons.wikimedia.org/wiki/File:Spelen_van_kinderen_aan_het_strand_-_SoundCloud_-_Beeld_en_Geluid.ogg" target="_blank" rel="noopener">strand</a>), CC BY-SA 3.0</p>
    </footer>`;
}

// Het programma loopt als één dag van ochtendzand via avondrood naar de sterrennacht.
function renderProgram(program, isDay) {
  const text = (item) => `
    <p class="now-badge" hidden>Nu</p>
    <time datetime="${CONTENT.date}T${item.time === '24:00' ? '23:59' : item.time}">${item.time}</time>
    <h3>${escapeHtml(item.title)}</h3>
    <p>${escapeHtml(item.text)}</p>`;
  const sunset = program.find((item) => item.kind === 'zonsondergang');
  const night = program.find((item) => item.kind === 'nacht');
  // sterren: elke keer dezelfde hemel, dichter bovenin en niet achter de tekst
  let seed = 25062027;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 150 }, () => {
    const x = random() * 100;
    const y = random() ** 1.5 * 100;
    const size = 0.45 + random() ** 4 * 1.3;
    const behindText = y > 24 && y < 88 ? (x > 34 && x < 66 ? 'all' : x > 8 && x < 92 ? 'phone' : '') : '';
    if (behindText === 'all') return '';
    const twinkle = size > 0.8 ? ` twinkle" style="animation-delay:-${(random() * 5).toFixed(1)}s` : '';
    return `<circle cx="${x.toFixed(1)}%" cy="${y.toFixed(1)}%" r="${size.toFixed(2)}" opacity="${(0.3 + random() * 0.7).toFixed(2)}" class="${behindText}${twinkle}" />`;
  }).join('');
  return `
    <section class="day${isDay ? '' : ' day-evening'}" id="programma">
      <div class="day-sun" id="day-sun" aria-hidden="true">${sunRays()}</div>
      <div class="day-head reveal">
        <p class="eyebrow">Programma</p>
        <h2 class="title">${isDay ? 'De dag' : 'De avond'}</h2>
      </div>
      <div class="day-track">
        <div class="day-line" aria-hidden="true"></div>
        <ol class="timeline">
          ${program
            .filter((item) => !item.kind)
            .map(
              (item) => `
            <li data-time="${item.time}">
              ${item.photo ? `<figure class="reveal-photo">${picture(item.photo, { sizes: '(min-width: 820px) 440px, 100vw' })}</figure>` : ''}
              <div class="moment-text reveal">${text(item)}</div>
            </li>`,
            )
            .join('')}
        </ol>
      </div>
      ${
        sunset
          ? `<div class="dusk" data-time="${sunset.time}">
        ${picture(sunset.photo, { sizes: '100vw' })}
        <div class="moment-text reveal">${text(sunset)}</div>
      </div>`
          : ''
      }
      ${
        night
          ? `<div class="night" data-time="${night.time}">
        <svg class="stars" aria-hidden="true">${stars}</svg>
        <div class="moment-text reveal"><i class="moon reveal" aria-hidden="true"></i>${text(night)}</div>
      </div>`
          : ''
      }
    </section>`;
}

function renderMoments() {
  const { moments } = CONTENT;
  if (!moments?.items.length) return '';
  return `
    <section class="section section-tint" id="momenten">
      <div class="story">
        <div class="story-head reveal">
          <p class="eyebrow">Wij samen</p>
          <h2 class="title">${escapeHtml(moments.title)}</h2>
          <p class="swipe-intro">${escapeHtml(CONTENT.match?.intro)}</p>
        </div>
        ${renderMatch()}
        <p class="lead story-lead reveal">${escapeHtml(moments.intro)}</p>
      </div>
      <ul class="polaroids" id="polaroids">
        ${moments.items
          .map(
            (item, i) => `
          <li>
            <button class="polaroid" type="button" data-photo="${i}" aria-label="Bekijk foto ${i + 1} van ${moments.items.length} groot">
              <span class="polaroid-photo">${picture(item.src, { alt: item.alt ?? item.caption ?? 'Maaike en Bas', sizes: '(min-width: 820px) 250px, 66vw', style: `object-position:${item.position ?? '50% 50%'}${item.zoom ? `;transform:scale(${item.zoom})` : ''}` })}</span>
              ${item.caption ? `<span class="polaroid-caption">${escapeHtml(item.caption)}</span>` : ''}
            </button>
          </li>`,
          )
          .join('')}
      </ul>
      <p class="polaroids-count" id="polaroids-count" aria-hidden="true"></p>
    </section>`;
}

// Hoe het begon: profielkaartjes om naar rechts te swipen (of op het hartje te tikken).
function renderMatch() {
  const { match } = CONTENT;
  if (!match?.profiles?.length) return '';
  const cards = match.profiles
    .map(
      (p, i) => `
        <article class="swipe-card" data-index="${i}" aria-label="Profiel van ${escapeHtml(p.name)}"${i ? ' aria-hidden="true"' : ''}>
          ${picture(p.photo, { sizes: '360px', widths: [480, 960], style: `object-position:${p.position ?? '50% 50%'}${p.zoom ? `;transform:scale(${p.zoom});transform-origin:${p.position ?? '50% 50%'}` : ''}` })}
          <span class="swipe-stamp swipe-stamp-yes" aria-hidden="true">Ja!</span>
          <span class="swipe-stamp swipe-stamp-no" aria-hidden="true">Nee</span>
          <div class="swipe-info">
            <h3>${escapeHtml(p.name)}${p.age ? ` <span class="swipe-age">${p.age}</span>` : ''}</h3>
            ${match.distance ? `<p class="swipe-distance"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/></svg>${escapeHtml(match.distance)}</p>` : ''}
            <p class="swipe-since">${escapeHtml(match.since ?? '')}</p>
            <p class="swipe-bio">${escapeHtml(p.bio)}</p>
          </div>
        </article>`,
    )
    .join('');
  return `
    <div class="swipe" id="swipe">
      <div class="swipe-deck">
        ${cards}
        <div class="swipe-toast" aria-hidden="true"><span class="swipe-toast-text"></span><small>Maaike &amp; Bas</small></div>
        <div class="swipe-match" hidden>
          <div class="swipe-match-photos" aria-hidden="true">
            ${sunRays()}
            ${match.profiles.map((p) => `<span>${picture(p.photo, { sizes: '220px', style: `object-position:${p.position ?? '50% 50%'}${p.zoom ? `;transform:scale(${p.zoom * 1.25});transform-origin:${p.position}` : ''}` })}</span>`).join('')}
          </div>
          <p class="swipe-match-title">${escapeHtml(match.title)}</p>
          <p class="swipe-match-text">${escapeHtml(match.text)}</p>
          <button type="button" class="swipe-again text-link">Nog een keer swipen</button>
        </div>
      </div>
      <div class="swipe-controls">
      ${match.how ? `<p class="swipe-how"><span>${escapeHtml(match.how)}</span><svg viewBox="0 0 40 16" aria-hidden="true"><path d="M2 8h34M29 2l7 6-7 6"/></svg></p>` : ''}
      <div class="swipe-buttons">
        <button type="button" class="swipe-btn swipe-btn-no" aria-label="Naar links: nee">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
        <button type="button" class="swipe-btn swipe-btn-yes" aria-label="Naar rechts: ja">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>
        </button>
      </div>
      </div>
      <p class="swipe-note" aria-live="polite"></p>
    </div>`;
}

function setupSwipe() {
  const root = $('#swipe');
  if (!root) return;
  const { match } = CONTENT;
  const deck = $('.swipe-deck', root);
  const note = $('.swipe-note', root); // voor schermlezers
  const toast = $('.swipe-toast', root);
  let toastTimer;
  const hideToast = () => { clearTimeout(toastTimer); toast.classList.remove('is-shown'); };
  const buttons = $('.swipe-controls', root);
  const matchCard = $('.swipe-match', root);
  const cards = () => [...root.querySelectorAll('.swipe-card:not(.is-gone)')].sort((a, b) => a.dataset.index - b.dataset.index);
  const THRESHOLD = 90;
  let lefts = 0;
  let lastLeft = -1;
  let busy = false;

  const setDrag = (card, x) => {
    card.style.transform = `translateX(${x}px) rotate(${x / 18}deg)`;
    card.style.setProperty('--yes', Math.max(0, Math.min(1, x / THRESHOLD)));
    card.style.setProperty('--no', Math.max(0, Math.min(1, -x / THRESHOLD)));
  };

  const like = (card) => {
    busy = true;
    note.textContent = '';
    hideToast();
    card.classList.add('is-flying');
    setDrag(card, Math.max(deck.offsetWidth, 320) * 1.4);
    card.classList.add('is-gone');
    const next = cards()[0];
    if (next) next.removeAttribute('aria-hidden');
    setTimeout(() => {
      card.hidden = true;
      busy = false;
      if (!next) showMatch();
    }, 450);
  };

  const refuse = (card) => {
    // eerst altijd de eerste tekst, daarna willekeurig, maar nooit twee keer dezelfde achter elkaar
    let pick = 0;
    if (lefts > 0 && match.left.length > 1) {
      do pick = Math.floor(Math.random() * match.left.length);
      while (pick === lastLeft);
    }
    lastLeft = pick;
    note.textContent = match.left[pick];
    // het berichtje komt als een chatbericht over de foto binnen en verdwijnt na een paar seconden
    $('.swipe-toast-text', toast).textContent = match.left[pick];
    toast.classList.remove('is-shown');
    void toast.offsetWidth;
    toast.classList.add('is-shown');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 3400);
    lefts += 1;
    card.classList.add('is-flying');
    setDrag(card, 0);
    card.classList.remove('is-shaking');
    void card.offsetWidth;
    card.classList.add('is-shaking');
  };

  const showMatch = () => {
    // na de match zijn de knoppen, de pil en de meldingen niet meer nodig
    buttons.hidden = true;
    note.hidden = true;
    matchCard.hidden = false;
    requestAnimationFrame(() => matchCard.classList.add('is-shown'));
  };

  $('.swipe-again', root).addEventListener('click', () => {
    matchCard.classList.remove('is-shown');
    matchCard.hidden = true;
    buttons.hidden = false;
    note.hidden = false;
    note.textContent = '';
    lefts = 0;
    root.querySelectorAll('.swipe-card').forEach((card, i) => {
      card.hidden = false;
      card.classList.remove('is-gone', 'is-flying', 'is-shaking');
      card.style.transform = '';
      card.style.removeProperty('--yes');
      card.style.removeProperty('--no');
      if (i === 0) card.removeAttribute('aria-hidden');
      else card.setAttribute('aria-hidden', 'true');
    });
  });

  $('.swipe-btn-yes', root).addEventListener('click', () => {
    const card = cards()[0];
    if (card && !busy) like(card);
  });
  $('.swipe-btn-no', root).addEventListener('click', () => {
    const card = cards()[0];
    if (!card || busy) return;
    card.classList.remove('is-flying');
    setDrag(card, -60);
    requestAnimationFrame(() => requestAnimationFrame(() => refuse(card)));
  });

  // Zodra de kaartjes in beeld komen, geeft het bovenste een duwtje naar rechts: zo zie je dat je kunt swipen.
  let touched = false;
  root.addEventListener('pointerdown', () => { touched = true; }, { once: true });
  const nudge = () => {
    const card = cards()[0];
    if (touched || busy || !card || card.dataset.index !== '0') return;
    card.classList.add('is-flying');
    setDrag(card, 70);
    setTimeout(() => { if (!touched) setDrag(card, 0); }, 650);
  };
  new IntersectionObserver(
    (entries, observer) => {
      if (!entries[0].isIntersecting) return;
      observer.disconnect();
      setTimeout(nudge, 700);
      setTimeout(nudge, 5000); // nog een keer als er nog niet geswipet is
    },
    { threshold: 0.35 },
  ).observe(deck);

  // Slepen met vinger of muis; verticaal scrollen op de telefoon blijft gewoon werken.
  let drag = null;
  deck.addEventListener('pointerdown', (event) => {
    const card = event.target.closest('.swipe-card');
    if (!card || busy || card !== cards()[0] || event.button > 0) return;
    drag = { card, startX: event.clientX, startY: event.clientY, x: 0, active: false, id: event.pointerId };
  });
  deck.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.active) {
      if (Math.abs(dx) < 8) return;
      if (Math.abs(dy) > Math.abs(dx)) { drag = null; return; } // de gast scrolt
      drag.active = true;
      drag.card.classList.remove('is-flying', 'is-shaking');
      deck.setPointerCapture(event.pointerId);
    }
    drag.x = dx;
    setDrag(drag.card, dx);
  });
  const release = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const { card, x, active } = drag;
    drag = null;
    if (!active) return;
    if (x > THRESHOLD) like(card);
    else if (x < -THRESHOLD) refuse(card);
    else {
      card.classList.add('is-flying');
      setDrag(card, 0);
    }
  };
  deck.addEventListener('pointerup', release);
  deck.addEventListener('pointercancel', release);
}

// Daggasten tellen af naar de ontvangst, avondgasten naar het begin van het avondfeest.
// Op de dag zelf en daarna past de tekst zich aan.
function startCountdown(isDay) {
  const start = moment(CONTENT.program.find((item) => isDay || !item.dagOnly).time);
  const today = moment('00:00');
  const end = moment('24:00');
  const root = $('#aftellen');
  const unit = (name) => $(`[data-unit="${name}"]`, root);
  let timer;

  const tick = () => {
    const left = start - now();
    if (left <= 0) {
      clearInterval(timer);
      const over = now() >= end;
      $('#count-title').textContent = over ? 'Op 25 juni 2027 zeiden wij' : 'Vandaag zeggen wij';
      $('.count-days', root).innerHTML = '<strong><em>ja!</em></strong>';
      $('.count-clock', root).hidden = true;
      // op de dag zelf staat het programma voorop, erna de foto's
      $('#uitnodiging').hidden = true;
      if (over) {
        for (const id of ['programma', 'locatie', 'dresscode', 'info', 'rsvp']) $(`#${id}`).hidden = true;
        $('.hero-lead').textContent = 'Wij zijn getrouwd!';
      }
      return;
    }
    const days = Math.floor(left / 86_400_000);
    if (now() >= today) $('#count-title').textContent = 'Vandaag is het zover!';
    $('.count-days', root).hidden = days === 0;
    unit('days').textContent = days;
    unit('days').nextElementSibling.textContent = days === 1 ? 'dag' : 'dagen';
    unit('hours').textContent = String(Math.floor(left / 3_600_000) % 24).padStart(2, '0');
    unit('minutes').textContent = String(Math.floor(left / 60_000) % 60).padStart(2, '0');
    unit('seconds').textContent = String(Math.floor(left / 1000) % 60).padStart(2, '0');
  };
  timer = setInterval(tick, 1000);
  tick();
}

// Op de trouwdag zelf krijgt het onderdeel dat bezig is het label "Nu".
function followProgram() {
  const items = [...document.querySelectorAll('#programma [data-time]')];
  const update = () => {
    const busy = now() < moment('24:00') ? items.filter((el) => moment(el.dataset.time) <= now()).at(-1) : null;
    items.forEach((el) => ($('.now-badge', el).hidden = el !== busy));
  };
  update();
  setInterval(update, 30_000);
}

// Eén zon loopt met het scrollen mee langs de lijn van het programma, buigt aan het eind af
// en zakt precies in de zon op de foto van de zonsondergang.
function setupSun() {
  const sun = $('#day-sun');
  const track = $('.day-track');
  const line = $('.day-line');
  const photo = $('.dusk img');
  if (!sun || !photo) return;
  // Maten van assets/sfeer-zonsondergang.jpg en de plek van de zon daarop. Vast, want de foto laadt pas als hij in de buurt komt.
  const PHOTO = { width: 1058, height: 1400, sunX: 0.332, sunY: 0.351 };
  const clamp = (value) => Math.max(0, Math.min(1, value));
  const ease = (value) => value * value * (3 - 2 * value);
  let queued = false;

  const place = () => {
    queued = false;
    const middle = innerHeight / 2;
    const trackBox = track.getBoundingClientRect();
    const lineBox = line.getBoundingClientRect();
    if (trackBox.top > innerHeight || trackBox.bottom < -innerHeight) return sun.style.setProperty('opacity', 0);
    const box = photo.getBoundingClientRect();
    const scale = Math.max(box.width / PHOTO.width, box.height / PHOTO.height);
    const [px, py] = getComputedStyle(photo).objectPosition.split(' ').map((v) => parseFloat(v) / 100);
    const target = {
      x: box.left + (box.width - PHOTO.width * scale) * px + PHOTO.width * scale * PHOTO.sunX,
      y: box.top + (box.height - PHOTO.height * scale) * py + PHOTO.height * scale * PHOTO.sunY,
    };
    const start = innerHeight * 1.05; // vanaf hier trekt de echte zon aan de getekende
    const progress = clamp((start - target.y) / (start - middle));
    const bend = ease(clamp((progress - 0.3) / 0.7));
    const x = lineBox.left + (target.x - lineBox.left) * bend;
    const y = Math.max(middle, trackBox.top + 36);
    const size = 1 + bend * 1.1;
    sun.style.opacity = 1 - clamp((progress - 0.76) / 0.2);
    sun.style.setProperty('--rays', 1 - clamp((progress - 0.45) / 0.4));
    sun.style.transform = `translate(${x}px, ${y}px) scale(${size})`;
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(place);
  };
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);
  queue();
}

function setupReveal() {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
          observer.unobserve(entry.target);
        }
      }
    },
    { rootMargin: '0px 0px -10% 0px' },
  );
  document.querySelectorAll('.reveal, .reveal-photo').forEach((el) => observer.observe(el));
}

// De zwevende knop onderin. Wie nog niet heeft gereageerd, ziet "RSVP", maar pas na het programma:
// zo bekijkt iedereen eerst de uitnodiging. Wie al heeft gereageerd, komt meestal terug om iets op te zoeken
// en krijgt daarom meteen snelkoppelingen naar programma, route en het eigen antwoord.
const dock = { answered: false, pastHero: false, pastProgram: false, atRsvp: false };

function updateDock() {
  const el = $('#dock');
  if (dock.drawn !== dock.answered) {
    dock.drawn = dock.answered;
    el.innerHTML = dock.answered
      ? '<a href="#programma">Programma</a><a href="#locatie">Locatie</a><a href="#rsvp">Antwoord</a>'
      : '<a href="#rsvp">RSVP</a>';
  }
  const visible = !dock.atRsvp && !$('#rsvp').hidden && (dock.answered ? dock.pastHero : dock.pastProgram);
  el.classList.toggle('visible', visible);
  el.inert = !visible;
}

function setupDock() {
  $('#dock').hidden = false;
  const watch = (target, onChange, options) => new IntersectionObserver(([entry]) => { onChange(entry); updateDock(); }, options).observe(target);
  watch($('.hero'), (entry) => (dock.pastHero = entry.intersectionRatio < 0.1), { threshold: [0, 0.1, 0.2] });
  watch($('#programma'), (entry) => {
    if (!entry.isIntersecting && entry.boundingClientRect.top < 0) dock.pastProgram = true;
  });
  watch($('#rsvp'), (entry) => (dock.atRsvp = entry.isIntersecting), { rootMargin: '0px 0px -25% 0px' });
  updateDock();
}

function setupCopy() {
  document.querySelectorAll('[data-copy]').forEach((button) => {
    const label = button.textContent;
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copy);
        button.textContent = 'Gekopieerd';
      } catch {
        button.textContent = 'Kopiëren lukt hier niet';
      }
      setTimeout(() => (button.textContent = label), 2000);
    });
  });
}

/* ---------- Polaroids groot bekijken ---------- */

function setupViewer() {
  const { items } = CONTENT.moments;
  const strip = $('#polaroids');
  const viewer = $('#viewer');
  const track = $('#viewer-track');
  if (!strip || !viewer?.showModal) return;

  // teller onder de rij op de telefoon
  const count = $('#polaroids-count');
  const nearest = (el) => {
    const middle = el.scrollLeft + el.clientWidth / 2;
    const distances = [...el.children].map((child) => Math.abs(child.offsetLeft + child.offsetWidth / 2 - middle));
    return distances.indexOf(Math.min(...distances));
  };
  const onStrip = () => (count.textContent = `${nearest(strip) + 1} / ${items.length}`);
  strip.addEventListener('scroll', onStrip, { passive: true });
  onStrip();

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let current = 0;
  const mark = (index) => {
    current = index;
    $('#viewer-count').textContent = `${index + 1} van ${items.length}`;
    $('.viewer-prev').disabled = index === 0;
    $('.viewer-next').disabled = index === items.length - 1;
  };
  const go = (index, smooth = true) => {
    const target = Math.max(0, Math.min(items.length - 1, index));
    track.scrollTo({ left: target * track.clientWidth, behavior: smooth && !calm.matches ? 'smooth' : 'instant' });
    mark(target);
  };
  // niet elke browser meldt wanneer het scrollen klaar is; daarom wachten we tot het even stil is
  let settled;
  track.addEventListener(
    'scroll',
    () => {
      clearTimeout(settled);
      settled = setTimeout(() => mark(Math.round(track.scrollLeft / track.clientWidth)), 90);
    },
    { passive: true },
  );
  addEventListener('resize', () => viewer.open && go(current, false));

  strip.addEventListener('click', (event) => {
    const button = event.target.closest('[data-photo]');
    if (!button) return;
    if (!track.childElementCount) {
      track.innerHTML = items
        .map((item) => `<figure>${picture(item.src, { alt: item.alt ?? item.caption ?? 'Maaike en Bas', sizes: '100vw' })}</figure>`)
        .join('');
    }
    viewer.showModal();
    document.body.classList.add('is-viewing');
    go(Number(button.dataset.photo), false);
  });
  viewer.addEventListener('close', () => {
    document.body.classList.remove('is-viewing');
    const button = $(`[data-photo="${current}"]`, strip);
    strip.scrollTo({ left: button.parentElement.offsetLeft - (strip.clientWidth - button.offsetWidth) / 2, behavior: 'instant' });
    button.focus({ preventScroll: true });
  });
  $('.viewer-prev').addEventListener('click', () => go(current - 1));
  $('.viewer-next').addEventListener('click', () => go(current + 1));
  $('.viewer-close').addEventListener('click', () => viewer.close());
  track.addEventListener('click', (event) => event.target.tagName !== 'IMG' && viewer.close());
  viewer.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault(); // anders schuift de browser zelf ook nog een stukje op
    go(current + step);
  });
}

/* ---------- RSVP-formulier ---------- */

function choicesHtml(name, type, selected, { withDecline = true } = {}) {
  return `
    <div class="choices">
      ${OPTIONS[type]
        .filter(([value]) => withDecline || value !== 'nee')
        .map(
          ([value, label]) => `
        <label class="choice">
          <input type="radio" name="${name}" value="${value}" ${selected === value ? 'checked' : ''}>
          <span>${label}</span>
        </label>`,
        )
        .join('')}
    </div>`;
}

function renderForm(invitation, previous) {
  // `previous` is er alleen als een eerder verstuurd antwoord wordt gewijzigd
  const card = $('#rsvp-card');
  const plusOne = previous?.plusOne;
  const plural = invitation.guests.length > 1;
  const isDay = invitation.type === 'dag';
  const optional = '<span class="hint">(optioneel)</span>';
  const error = (id) => `<p class="guest-error" id="fout-${id}"></p>`;

  card.innerHTML = `
    <form id="rsvp-form" novalidate>
      ${
        plural
          ? `<div class="everyone">
        <p id="everyone-label">In één keer voor iedereen</p>
        <div role="group" aria-labelledby="everyone-label">
          <button type="button" data-everyone="${isDay ? 'beide' : 'avond'}">Wij komen allemaal${isDay ? ', de hele dag' : ''}</button>
          <button type="button" data-everyone="nee">Wij kunnen helaas niet</button>
        </div>
      </div>`
          : ''
      }
      ${invitation.guests
        .map((name, i) => {
          const answer = previous?.guests[i];
          return `
          <fieldset class="guest" data-guest="${i}" aria-describedby="fout-${i}">
            <legend>${escapeHtml(name)}</legend>
            ${choicesHtml(`att-${i}`, invitation.type, answer?.attendance)}
            <div class="field diet" ${!answer || answer.attendance === 'nee' ? 'hidden' : ''}>
              <label for="diet-${i}">Dieetwensen of allergieën ${optional}</label>
              <input id="diet-${i}" name="diet-${i}" maxlength="300" autocomplete="off" value="${escapeHtml(answer?.diet)}">
            </div>
            ${error(i)}
          </fieldset>`;
        })
        .join('')}

      ${
        invitation.plusOne
          ? `
        <fieldset class="guest" data-plus-one aria-describedby="fout-plus">
          <legend>Introducé</legend>
          <p class="plus-one-question">Neem je iemand mee?</p>
          <div class="choices">
            <label class="choice"><input type="radio" name="plus" value="ja" ${plusOne ? 'checked' : ''}><span>Ja, graag</span></label>
            <label class="choice"><input type="radio" name="plus" value="nee" ${previous && !plusOne ? 'checked' : ''}><span>Nee</span></label>
          </div>
          <div class="plus-one-details" ${plusOne ? '' : 'hidden'}>
            <div class="field">
              <label for="plus-name">Naam introducé</label>
              <input id="plus-name" name="plus-name" autocomplete="off" maxlength="100" value="${escapeHtml(plusOne?.name)}">
            </div>
            ${
              invitation.type === 'dag'
                ? `<fieldset class="field"><legend>Aanwezig</legend>${choicesHtml('att-plus', 'dag', plusOne?.attendance, { withDecline: false })}</fieldset>`
                : ''
            }
            <div class="field">
              <label for="plus-diet">Dieetwensen of allergieën ${optional}</label>
              <input id="plus-diet" name="plus-diet" maxlength="300" value="${escapeHtml(plusOne?.diet)}">
            </div>
          </div>
          ${error('plus')}
        </fieldset>`
          : ''
      }

      <div class="field">
        <label for="song">Welk nummer krijgt ${plural ? 'jullie' : 'jou'} gegarandeerd de dansvloer op? ${optional}</label>
        <input id="song" name="song" maxlength="200" value="${escapeHtml(previous?.song)}">
      </div>
      <div class="field">
        <label for="message">Nog iets dat ${plural ? 'jullie met ons willen' : 'je met ons wilt'} delen? ${optional}</label>
        <textarea id="message" name="message" maxlength="2000">${escapeHtml(previous?.message)}</textarea>
      </div>
      <div class="field wish-field">
        <label for="wish">Een lieve boodschap of wens voor ons ${optional}</label>
        <textarea id="wish" name="wish" rows="5" maxlength="2000" placeholder="Een wens, een mooie herinnering of een goed advies voor het bruidspaar…">${escapeHtml(previous?.wish)}</textarea>
      </div>

      <p class="form-error" id="form-error" role="alert"></p>
      <button class="button" type="submit">${previous ? 'Wijziging opslaan' : 'Verstuur antwoord'}</button>
      ${previous ? '<button class="text-link" type="button" id="cancel-edit">Annuleren, laat mijn antwoord staan</button>' : ''}
    </form>`;

  const form = $('#rsvp-form');

  // Dieetveld alleen tonen bij iemand die komt; introducé-velden alleen bij "ja".
  const sync = () => {
    for (const guest of form.querySelectorAll('[data-guest]')) {
      const picked = $('input[type="radio"]:checked', guest)?.value;
      $('.diet', guest).hidden = !picked || picked === 'nee';
    }
    // wie zelf niet komt, neemt ook niemand mee
    const plusBlock = $('[data-plus-one]', form);
    if (plusBlock) plusBlock.hidden = everyoneDeclined(form);
    const details = $('.plus-one-details', form);
    if (details) details.hidden = $('input[name="plus"]:checked', form)?.value !== 'ja';
  };

  if (!previous) restoreDraft(form, invitation.code);
  sync();
  if (!previous) form.addEventListener('input', () => saveDraft(form, invitation.code));
  form.addEventListener('change', (event) => {
    sync();
    showProblem(event.target.closest('.guest'), '');
  });
  $('#cancel-edit')?.addEventListener('click', () => {
    renderConfirmation(invitation, previous);
    $('#rsvp-card').scrollIntoView({ block: 'center' });
    $('.confirmation h3').focus({ preventScroll: true });
  });

  form.addEventListener('click', (event) => {
    const everyone = event.target.closest('[data-everyone]')?.dataset.everyone;
    if (!everyone) return;
    for (const guest of form.querySelectorAll('[data-guest]')) {
      $(`input[value="${everyone}"]`, guest).checked = true;
      showProblem(guest, '');
    }
    sync();
    if (!previous) saveDraft(form, invitation.code);
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    form.querySelectorAll('.guest').forEach((guest) => showProblem(guest, ''));
    $('#form-error').textContent = '';
    const { problems, rsvp } = readForm(form, invitation);
    if (problems.length) {
      problems.forEach(({ guest, text, field }) => showProblem(guest, text, field));
      $('#form-error').textContent = problems.length === 1 ? 'Er staat nog één vraag open.' : `Er staan nog ${problems.length} vragen open.`;
      const { guest, field } = problems[0];
      guest.scrollIntoView({ block: 'center' });
      $(field, guest).focus({ preventScroll: true });
      return;
    }
    const button = $('button[type="submit"]', form);
    button.disabled = true;
    button.textContent = 'Versturen…';
    try {
      const saved = await saveRsvp(invitation.code, rsvp);
      clearDraft(invitation.code);
      renderConfirmation(invitation, saved, true);
      sealAnswer();
    } catch {
      $('#form-error').textContent = 'Het versturen is niet gelukt. Je antwoord is nog niet opgeslagen. Controleer je internetverbinding en probeer het nog eens.';
      button.disabled = false;
      button.textContent = previous ? 'Wijziging opslaan' : 'Verstuur antwoord';
    }
  });
}

const everyoneDeclined = (form) => {
  const picked = [...form.querySelectorAll('[data-guest] input[type="radio"]:checked')];
  return picked.length === form.querySelectorAll('[data-guest]').length && picked.every((input) => input.value === 'nee');
};

// Een foutmelding staat bij de persoon om wie het gaat, en is ook voor schermlezers aan het veld gekoppeld.
function showProblem(guest, text, field) {
  if (!guest) return;
  $('.guest-error', guest).textContent = text;
  guest.querySelectorAll('[aria-invalid]').forEach((input) => input.removeAttribute('aria-invalid'));
  if (!text) return;
  const first = $(field, guest);
  const inputs = first.type === 'radio' ? guest.querySelectorAll(`[name="${first.name}"]`) : [first];
  inputs.forEach((input) => input.setAttribute('aria-invalid', 'true'));
}

// Een half ingevuld formulier blijft bewaard op het apparaat van de gast tot het is verstuurd.
const draftKey = (code) => `concept:${code}`;

function saveDraft(form, code) {
  try {
    localStorage.setItem(draftKey(code), JSON.stringify([...new FormData(form)]));
  } catch {}
}

function restoreDraft(form, code) {
  try {
    for (const [name, value] of JSON.parse(localStorage.getItem(draftKey(code))) ?? []) {
      const field = form.elements[name];
      if (field) field.value = value;
    }
  } catch {}
}

function clearDraft(code) {
  try {
    localStorage.removeItem(draftKey(code));
  } catch {}
}

function readForm(form, invitation) {
  const data = new FormData(form);
  const problems = [];
  const guests = invitation.guests.map((name, i) => {
    const attendance = data.get(`att-${i}`);
    if (!attendance) problems.push({ guest: $(`[data-guest="${i}"]`, form), field: 'input', text: invitation.guests.length > 1 ? `Laat je nog weten of ${name} erbij is?` : 'Laat je nog weten of je erbij bent?' });
    return { name, attendance, diet: attendance === 'nee' ? '' : (data.get(`diet-${i}`)?.trim() ?? '') };
  });

  let plusOne = null;
  if (invitation.plusOne && !everyoneDeclined(form)) {
    const guest = $('[data-plus-one]', form);
    const answer = data.get('plus');
    if (!answer) problems.push({ guest, field: 'input', text: 'Laat je nog weten of je een introducé meeneemt?' });
    if (answer === 'ja') {
      plusOne = {
        name: data.get('plus-name').trim(),
        attendance: invitation.type === 'dag' ? data.get('att-plus') : 'avond',
        diet: data.get('plus-diet').trim(),
      };
      if (!plusOne.name) problems.push({ guest, field: '#plus-name', text: 'Wat is de naam van je introducé?' });
      else if (!plusOne.attendance) problems.push({ guest, field: '[name="att-plus"]', text: 'Laat je nog weten wanneer je introducé erbij is?' });
    }
  }

  return {
    problems,
    rsvp: {
      guests,
      plusOne,
      song: data.get('song').trim(),
      message: data.get('message').trim(),
      wish: data.get('wish').trim(),
    },
  };
}

/* ---------- Bevestiging ---------- */

function renderConfirmation(invitation, rsvp, justSent = false) {
  const people = [...rsvp.guests, ...(rsvp.plusOne ? [rsvp.plusOne] : [])];
  const attending = people.filter((person) => person.attendance !== 'nee');
  const plural = invitation.guests.length > 1;

  const title = attending.length ? (plural ? 'Dank jullie wel' : 'Dank je wel') : 'Wat jammer';
  const text = attending.length
    ? `Leuk dat ${plural ? 'jullie' : 'je'} erbij ${plural ? 'zijn' : 'bent'}. We kijken ernaar uit!`
    : `Jammer dat ${plural ? 'jullie' : 'je'} er niet bij ${plural ? 'kunnen' : 'kunt'} zijn. Bedankt voor het laten weten.`;

  $('#rsvp-card').innerHTML = `
    <div class="confirmation${justSent ? ' is-new' : ''}">
      ${attending.length ? `<div class="confirm-sun" aria-hidden="true">${sunRays()}</div>` : ''}
      <h3 tabindex="-1">${title}</h3>
      <p>${text}</p>
      <ul class="summary">
        ${people
          .map(
            (person) => `
          <li>
            <span>${escapeHtml(person.name)}</span>
            <span>${SUMMARY_LABELS[person.attendance]}</span>
          </li>`,
          )
          .join('')}
      </ul>
      <div class="confirmation-actions">
        ${
          attending.length
            ? `<button class="button" type="button" id="add-calendar">Zet in je agenda</button>
        <a class="text-link" href="${escapeHtml(googleCalendarLink(attending))}" target="_blank" rel="noopener">Google Agenda</a>`
            : ''
        }
        <button class="text-link" type="button" id="edit-rsvp">Antwoord wijzigen</button>
      </div>
    </div>`;

  const closed = deadlinePassed();
  const until = CONTENT.rsvpDeadline.replace(/\s\d{4}$/, '');
  $('#rsvp-lead').textContent = closed
    ? `Is er iets veranderd? ${plural ? 'Sturen jullie' : 'Stuur'} ons dan een berichtje.`
    : `${plural ? 'Jullie kunnen jullie' : 'Je kunt je'} antwoord tot en met ${until} wijzigen.`;
  $('#edit-rsvp').hidden = closed;
  dock.answered = true;
  updateDock();
  if (justSent) {
    $('#rsvp-card').scrollIntoView({ block: 'center' });
    $('.confirmation h3').focus({ preventScroll: true });
  }

  $('#edit-rsvp').addEventListener('click', () => {
    renderForm(invitation, rsvp);
    $('#rsvp-form input')?.focus({ preventScroll: true });
    $('#rsvp-card').scrollIntoView({ block: 'start' });
  });
  $('#add-calendar')?.addEventListener('click', () => downloadCalendar(attending));
}

// De gast kreeg een brief en stuurt er een terug: vier kleppen vouwen dicht, het zegel gaat erop,
// en de envelop vliegt weg. Tikken slaat het over.
function sealAnswer() {
  const card = $('#rsvp-card');
  const letter = document.createElement('div');
  letter.className = 'letter';
  letter.setAttribute('aria-hidden', 'true');
  letter.innerHTML = '<i class="flap-left"></i><i class="flap-right"></i><i class="flap-bottom"></i><i class="flap-top"></i><img src="assets/zegel.webp" alt="">';
  card.classList.add('is-sealing');
  card.append(letter);
  const finish = () => {
    clearTimeout(timer);
    letter.remove();
    card.classList.remove('is-sealing');
  };
  const timer = setTimeout(finish, 2700);
  letter.addEventListener('click', finish);
}

/* ---------- Agenda (.ics) ---------- */

// Begin, einde en omschrijving van de afspraak, passend bij wanneer deze gasten komen.
function calendarEvent(attending) {
  const day = attending.some((person) => ['beide', 'dag'].includes(person.attendance));
  const evening = attending.some((person) => ['beide', 'avond'].includes(person.attendance));
  const items = CONTENT.program.filter((item) => (item.dagOnly ? day : evening));
  const eveningStart = CONTENT.program.find((item) => !item.dagOnly).time;
  const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return {
    title: `Bruiloft ${CONTENT.couple}`,
    start: stamp(moment(items[0].time)),
    end: stamp(moment(evening ? '24:00' : eveningStart)),
    location: [CONTENT.venue.name, ...CONTENT.venue.address].join(', '),
    details: [...items.map((item) => `${item.time} ${item.title}`), '', `Dresscode: ${CONTENT.dresscode.title.toLowerCase()}`].join('\n'),
  };
}

function googleCalendarLink(attending) {
  const event = calendarEvent(attending);
  return `https://calendar.google.com/calendar/render?${new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: `${event.start}/${event.end}`,
    location: event.location,
    details: event.details,
  })}`;
}

function downloadCalendar(attending) {
  const event = calendarEvent(attending);
  const text = (value) => value.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Maaike en Bas//Bruiloft//NL',
    'BEGIN:VEVENT',
    `UID:bruiloft-${CONTENT.date}@maaike-en-bas`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`,
    `DTSTART:${event.start}`,
    `DTEND:${event.end}`,
    `SUMMARY:${text(event.title)}`,
    `LOCATION:${text(event.location)}`,
    `DESCRIPTION:${text(event.details)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .map((line) => line.replace(/(.{60})(?=.)/gu, '$1\r\n ')) // lange regels horen in dit bestandstype te worden afgebroken
    .join('\r\n');

  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  link.download = 'bruiloft-maaike-en-bas.ics';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

init();
