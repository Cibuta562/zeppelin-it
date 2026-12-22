import { createBackend, BackendError, MAX_SCORE_PER_LEVEL } from './backend.js';
import { Game } from './game.js';
import { LEVELS, ENDLESS } from './levels.js';
import { UPGRADES } from './upgrades.js';
import { Sfx } from './audio.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString('ro-RO');
const sfx = new Sfx();

let backend;
let session = null; // { user: { username }, progress }
let game = null;
let currentLevel = 1;
let authMode = 'login';
let fireMode = readSetting('zeppelin-fire-mode', 'auto'); // 'auto' | 'manual'

function readSetting(key, fallback) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function setFireMode(mode) {
  fireMode = mode;
  try {
    localStorage.setItem('zeppelin-fire-mode', mode);
  } catch {}
  for (const seg of document.querySelectorAll('[data-fire-mode]')) seg.setAttribute('aria-checked', String(seg.dataset.fireMode === mode));
  $('fire-mode-hint').textContent =
    mode === 'auto'
      ? 'Pe telefon, nava trage singură cât timp ții degetul pe ecran.'
      : 'Pe telefon, tragi doar cât ții apăsat butonul FOC din colțul de jos.';
}

function show(screen) {
  for (const el of document.querySelectorAll('.screen')) el.classList.toggle('is-active', el.id === `screen-${screen}`);
}

// ── Autentificare ────────────────────────────────────────────────────────────

function setAuthMode(mode) {
  authMode = mode;
  for (const tab of document.querySelectorAll('.tab')) {
    const active = tab.dataset.mode === mode;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
  }
  $('auth-submit').textContent = mode === 'login' ? 'Intră în joc' : 'Creează cont';
  $('auth-form').password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  setPasswordVisible(false);
  showAuthError('');
}

function setPasswordVisible(visible) {
  $('password').type = visible ? 'text' : 'password';
  const toggle = $('toggle-password');
  toggle.setAttribute('aria-pressed', String(visible));
  toggle.setAttribute('aria-label', visible ? 'Ascunde parola' : 'Arată parola');
}

function showAuthError(message) {
  $('auth-error').textContent = message;
  $('auth-error').hidden = !message;
}

async function onAuthSubmit(e) {
  e.preventDefault();
  sfx.unlock();
  const form = e.currentTarget;
  const username = form.username.value.trim();
  const password = form.password.value;
  if (!username || !password) return showAuthError('Completează utilizatorul (sau emailul) și parola.');

  const button = $('auth-submit');
  button.disabled = true;
  showAuthError('');
  try {
    session = authMode === 'login' ? await backend.login(username, password) : await backend.register(username, password);
    form.reset();
    setPasswordVisible(false);
    openMenu();
  } catch (err) {
    showAuthError(err instanceof BackendError ? err.message : 'Ceva n-a mers. Încearcă din nou.');
    console.error(err);
  } finally {
    button.disabled = false;
  }
}

async function logout() {
  try {
    await backend.logout();
  } catch (err) {
    console.error(err);
  }
  session = null;
  setAuthMode('login');
  show('auth');
}

// ── Meniu ────────────────────────────────────────────────────────────────────

function openMenu(notice = '') {
  $('pilot-name').textContent = session.user.username;
  $('menu-notice').textContent = notice;
  $('menu-notice').hidden = !notice;
  $('hangar-error').hidden = true;
  renderLevels();
  renderEndless();
  renderHangar();
  show('menu');
  loadLeaderboard();
}

function renderLevels() {
  const { progress } = session;
  $('total-score').textContent = fmt(progress.totalScore);
  const list = $('levels');
  list.replaceChildren();
  for (const info of progress.levels) {
    const level = LEVELS.find((l) => l.id === info.level);
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `level ${info.unlocked ? '' : 'is-locked'} ${info.completed ? 'is-done' : ''}`;
    card.disabled = !info.unlocked;
    card.innerHTML = `
      <span class="level-num">${level.id}</span>
      <span class="level-info">
        <strong></strong>
        <small></small>
      </span>
      <span class="level-meta"></span>`;
    card.querySelector('strong').textContent = level.name;
    card.querySelector('small').textContent = info.unlocked ? level.intro : 'Termină nivelul anterior ca să-l deblochezi.';
    card.querySelector('.level-meta').innerHTML = info.unlocked
      ? `<span class="badge">${info.completed ? '✓ Complet' : 'Nou'}</span><span>Record ${fmt(info.bestScore)}</span>`
      : '<span class="badge badge-lock">Blocat</span>';
    card.addEventListener('click', () => startLevel(level.id));
    list.append(card);
  }
}

function renderEndless() {
  const { bestScore, bestWave } = session.progress.endless;
  $('endless-intro').textContent = ENDLESS.intro;
  $('endless-meta').innerHTML = bestWave
    ? `<span class="badge">Valul ${bestWave}</span><span>Record ${fmt(bestScore)}</span>`
    : '<span class="badge">Nou</span>';
}

function renderHangar() {
  const { credits, upgrades } = session.progress;
  $('credits').textContent = fmt(credits);
  const list = $('upgrades');
  list.replaceChildren();
  for (const upgrade of UPGRADES) {
    const level = upgrades[upgrade.id] ?? 0;
    const max = upgrade.costs.length;
    const cost = upgrade.costs[level];
    const card = document.createElement('article');
    card.className = 'upgrade';
    card.innerHTML = `
      <div class="upgrade-head"><strong></strong><span class="pips"></span></div>
      <p class="upgrade-desc"></p>
      <p class="upgrade-value"></p>
      <button type="button" class="btn upgrade-buy"></button>`;
    card.querySelector('strong').textContent = upgrade.name;
    card.querySelector('.upgrade-desc').textContent = upgrade.description;
    card.querySelector('.pips').innerHTML = Array.from({ length: max }, (_, i) => `<i class="${i < level ? 'on' : ''}"></i>`).join('');
    card.querySelector('.pips').setAttribute('aria-label', `Nivel ${level} din ${max}`);
    const current = upgrade.format(upgrade.values[level]);
    card.querySelector('.upgrade-value').textContent = level < max ? `${current} → ${upgrade.format(upgrade.values[level + 1])}` : current;
    const buy = card.querySelector('.upgrade-buy');
    if (level >= max) {
      buy.textContent = 'Maxim';
      buy.disabled = true;
    } else {
      buy.textContent = `Cumpără · ${fmt(cost)}`;
      buy.disabled = credits < cost;
      buy.classList.toggle('btn-primary', credits >= cost);
      buy.addEventListener('click', () => buyUpgrade(upgrade.id, buy));
    }
    list.append(card);
  }
}

async function buyUpgrade(id, button) {
  button.disabled = true;
  $('hangar-error').hidden = true;
  try {
    session.progress = await backend.buyUpgrade(id);
    sfx.unlock();
    sfx.play('power');
    renderHangar();
  } catch (err) {
    console.error(err);
    $('hangar-error').textContent = err.message;
    $('hangar-error').hidden = false;
    button.disabled = false;
  }
}

async function loadLeaderboard() {
  const list = $('leaderboard');
  list.innerHTML = '<li class="muted">Se încarcă…</li>';
  try {
    const rows = await backend.leaderboard();
    list.replaceChildren();
    if (!rows.length) list.innerHTML = '<li class="muted">Niciun scor încă. Fii primul!</li>';
    for (const row of rows) {
      const li = document.createElement('li');
      if (row.username === session?.user.username) li.className = 'is-me';
      const name = document.createElement('span');
      name.textContent = row.username;
      const score = document.createElement('strong');
      score.textContent = fmt(row.total);
      li.append(name, score);
      list.append(li);
    }
  } catch (err) {
    console.error(err);
    list.innerHTML = '<li class="muted">Clasamentul nu e disponibil.</li>';
  }
}

// ── Joc ──────────────────────────────────────────────────────────────────────

function startLevel(levelId) {
  sfx.unlock();
  currentLevel = levelId;
  $('overlay-result').hidden = true;
  $('overlay-pause').hidden = true;
  show('game');
  game ??= new Game($('canvas'), {
    sfx,
    onEnd: onLevelEnd,
    onPauseChange: (paused) => ($('overlay-pause').hidden = !paused),
    onError: (err) => leaveGame(`Jocul a întâmpinat o eroare și te-am întors la meniu (${err.message}).`),
  });
  game.autoFire = fireMode === 'auto';
  $('screen-game').querySelector('.stage').classList.toggle('is-manual', fireMode === 'manual');
  game.resize();
  game.start(levelId, session.progress.upgrades);
}

function leaveGame(notice = '') {
  game?.destroy();
  game = null;
  openMenu(notice);
}

async function onLevelEnd(result) {
  const prevBest = result.endless ? session.progress.endless.bestScore : session.progress.levels[result.level - 1].bestScore;
  $('result-title').textContent = result.endless
    ? `Ai ajuns la valul ${result.wave}`
    : result.completed
      ? `Nivelul ${result.level} complet!`
      : 'Misiune eșuată';
  $('result-score').textContent = fmt(result.score);
  $('result-kills').textContent = String(result.kills);
  $('result-best-label').textContent = result.endless ? 'Record infinit' : 'Record nivel';
  $('result-best').textContent = fmt(Math.max(prevBest, result.score));
  $('result-credits').textContent = `+${fmt(Math.min(result.score, MAX_SCORE_PER_LEVEL))}`;
  const isLast = result.level === LEVELS.length;
  $('btn-next').hidden = !result.completed || isLast;
  $('btn-retry').textContent = result.completed || result.endless ? 'Joacă din nou' : 'Încearcă din nou';
  $('overlay-result').hidden = false;
  if (result.completed && isLast) $('result-title').textContent = 'Ai învins Dreadnought-ul!';

  const status = $('result-save');
  status.className = 'save-status';
  status.textContent = 'Se salvează progresul…';
  $('btn-next').disabled = true;
  try {
    session.progress = result.endless
      ? await backend.saveEndless(result.score, result.wave)
      : await backend.saveResult(result.level, result.score, result.completed);
    status.textContent = result.score > prevBest ? 'Record nou salvat!' : 'Progres salvat.';
    status.classList.add('is-ok');
  } catch (err) {
    console.error(err);
    status.textContent = `Progresul nu a fost salvat: ${err.message}`;
    status.classList.add('is-error');
  } finally {
    $('btn-next').disabled = false;
  }
}

// ── Pornire ──────────────────────────────────────────────────────────────────

function bindUi() {
  for (const tab of document.querySelectorAll('.tab')) tab.addEventListener('click', () => setAuthMode(tab.dataset.mode));
  $('auth-form').addEventListener('submit', onAuthSubmit);
  $('toggle-password').addEventListener('click', () => {
    setPasswordVisible($('password').type === 'password');
    $('password').focus();
  });
  $('logout').addEventListener('click', logout);
  $('btn-pause').addEventListener('click', () => game?.setPaused(true));
  $('btn-resume').addEventListener('click', () => game?.setPaused(false));
  $('btn-quit').addEventListener('click', () => leaveGame());
  $('btn-home').addEventListener('click', () => leaveGame());
  $('btn-restart').addEventListener('click', () => startLevel(currentLevel));
  $('btn-pause-restart').addEventListener('click', () => startLevel(currentLevel));
  $('btn-next').addEventListener('click', () => startLevel(currentLevel + 1));
  $('btn-retry').addEventListener('click', () => startLevel(currentLevel));
  $('btn-menu').addEventListener('click', () => leaveGame());
  $('endless').addEventListener('click', () => startLevel(ENDLESS.id));

  for (const seg of document.querySelectorAll('[data-fire-mode]')) seg.addEventListener('click', () => setFireMode(seg.dataset.fireMode));
  setFireMode(fireMode === 'manual' ? 'manual' : 'auto');

  // Butonul de foc se ține apăsat; captura păstrează apăsarea chiar dacă degetul alunecă de pe el.
  const fire = $('btn-fire');
  const holdFire = (held) => {
    game?.setFireHeld(held);
    fire.classList.toggle('is-pressed', held);
  };
  fire.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    fire.setPointerCapture(e.pointerId);
    holdFire(true);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) fire.addEventListener(type, () => holdFire(false));
  fire.addEventListener('contextmenu', (e) => e.preventDefault());

  const renderMute = () => {
    $('btn-mute').setAttribute('aria-pressed', String(sfx.muted));
    $('btn-mute').setAttribute('aria-label', sfx.muted ? 'Pornește sunetul' : 'Oprește sunetul');
  };
  $('btn-mute').addEventListener('click', () => {
    sfx.unlock();
    sfx.toggleMute();
    renderMute();
  });
  window.addEventListener('keydown', (e) => {
    // R repornește nivelul curent: în joc, din pauză sau de pe ecranul de final.
    if (e.code === 'KeyR' && !e.repeat && game && e.target.tagName !== 'INPUT' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      startLevel(currentLevel);
      return;
    }
    if (e.code === 'KeyM' && game && e.target.tagName !== 'INPUT') {
      sfx.toggleMute();
      renderMute();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) game?.setPaused(true);
  });
  renderMute();
}

async function boot() {
  bindUi();
  try {
    backend = await createBackend();
    $('backend-note').textContent = `Date salvate în: ${backend.name}`;
    session = await backend.restore();
  } catch (err) {
    console.error(err);
    show('auth');
    showAuthError(err.message || 'Nu mă pot conecta la server.');
    return;
  }
  if (session) openMenu();
  else show('auth');
}

boot();
