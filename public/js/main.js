import { createBackend, BackendError } from './backend.js';
import { Game } from './game.js';
import { LEVELS } from './levels.js';
import { Sfx } from './audio.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString('ro-RO');
const sfx = new Sfx();

let backend;
let session = null; // { user: { username }, progress }
let game = null;
let currentLevel = 1;
let authMode = 'login';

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
  showAuthError('');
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
  if (!username || !password) return showAuthError('Completează utilizatorul și parola.');

  const button = $('auth-submit');
  button.disabled = true;
  showAuthError('');
  try {
    session = authMode === 'login' ? await backend.login(username, password) : await backend.register(username, password);
    form.reset();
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

function openMenu() {
  $('pilot-name').textContent = session.user.username;
  renderLevels();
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
  game ??= new Game($('canvas'), { sfx, onEnd: onLevelEnd, onPauseChange: (paused) => ($('overlay-pause').hidden = !paused) });
  game.resize();
  game.start(levelId);
}

function leaveGame() {
  game?.destroy();
  game = null;
  openMenu();
}

async function onLevelEnd(result) {
  const prevBest = session.progress.levels[result.level - 1].bestScore;
  $('result-title').textContent = result.completed ? `Nivelul ${result.level} complet!` : 'Misiune eșuată';
  $('result-score').textContent = fmt(result.score);
  $('result-kills').textContent = String(result.kills);
  $('result-best').textContent = fmt(Math.max(prevBest, result.score));
  const isLast = result.level === LEVELS.length;
  $('btn-next').hidden = !result.completed || isLast;
  $('btn-retry').textContent = result.completed ? 'Joacă din nou' : 'Încearcă din nou';
  $('overlay-result').hidden = false;
  if (result.completed && isLast) $('result-title').textContent = 'Ai învins nava-amiral!';

  const status = $('result-save');
  status.className = 'save-status';
  status.textContent = 'Se salvează progresul…';
  $('btn-next').disabled = true;
  try {
    session.progress = await backend.saveResult(result.level, result.score, result.completed);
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
  $('logout').addEventListener('click', logout);
  $('btn-pause').addEventListener('click', () => game?.setPaused(true));
  $('btn-resume').addEventListener('click', () => game?.setPaused(false));
  $('btn-quit').addEventListener('click', leaveGame);
  $('btn-next').addEventListener('click', () => startLevel(currentLevel + 1));
  $('btn-retry').addEventListener('click', () => startLevel(currentLevel));
  $('btn-menu').addEventListener('click', leaveGame);

  const renderMute = () => {
    $('btn-mute').textContent = sfx.muted ? '✕' : '♪';
    $('btn-mute').setAttribute('aria-pressed', String(sfx.muted));
  };
  $('btn-mute').addEventListener('click', () => {
    sfx.unlock();
    sfx.toggleMute();
    renderMute();
  });
  window.addEventListener('keydown', (e) => {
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
