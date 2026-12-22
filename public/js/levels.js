// Tipurile de nave inamice. speed în px/s, fireEvery în secunde.
// Fișierul e importat și de server (numărul de niveluri), deci conține doar date.
export const ENEMY_TYPES = {
  scout:    { hp: 1, speed: 120, radius: 16, points: 100, color: '#ff4d6d' },
  zigzag:   { hp: 1, speed: 135, radius: 15, points: 150, color: '#c77dff', amplitude: 90, frequency: 2.4 },
  gunner:   { hp: 3, speed: 70,  radius: 20, points: 250, color: '#ff9f1c', fireEvery: 1.8 },
  kamikaze: { hp: 1, speed: 210, radius: 13, points: 200, color: '#ffd60a', turnRate: 1.6 },
  asteroid: { hp: 4, speed: 75,  radius: 26, points: 120, color: '#a68a64' },
  tank:     { hp: 7, speed: 45,  radius: 24, points: 450, color: '#4895ef', fireEvery: 2.4, spread: 0.25 },
  splitter: { hp: 2, speed: 95,  radius: 18, points: 220, color: '#2ec4b6', splitsInto: 'mini' },
  mini:     { hp: 1, speed: 160, radius: 10, points: 60,  color: '#90f1ef' },
};

export const BOSSES = {
  flagship: {
    name: 'Nava-amiral',
    hp: 60,
    radius: 56,
    points: 5000,
    color: '#ff006e',
    hull: '#5a0f2e',
    fireEvery: 1.7,
    patterns: ['spread', 'aimed'],
    minion: 'kamikaze',
  },
  dreadnought: {
    name: 'Dreadnought',
    hp: 110,
    radius: 66,
    points: 10000,
    color: '#9d4edd',
    hull: '#2a0f45',
    fireEvery: 1.35,
    patterns: ['spread', 'ring', 'aimed'],
    minion: 'splitter',
  },
};

// goal = nave distruse necesare; spawnEvery scade spre spawnMin pe măsură ce avansezi în nivel.
export const LEVELS = [
  {
    id: 1,
    name: 'Patrula de frontieră',
    intro: 'Nave de recunoaștere. Distruge 15.',
    goal: 15,
    spawnEvery: 1.15,
    spawnMin: 0.8,
    mix: { scout: 1 },
    background: ['#05060f', '#0b1030'],
  },
  {
    id: 2,
    name: 'Escadrila de interceptoare',
    intro: 'Interceptoare în zigzag și tunari care trag înapoi. Distruge 25.',
    goal: 25,
    spawnEvery: 0.95,
    spawnMin: 0.6,
    mix: { scout: 0.35, zigzag: 0.4, gunner: 0.25 },
    background: ['#090514', '#24103a'],
  },
  {
    id: 3,
    name: 'Nava-amiral',
    intro: 'Kamikaze și tunari. Distruge 30, apoi înfruntă nava-amiral.',
    goal: 30,
    spawnEvery: 0.8,
    spawnMin: 0.5,
    mix: { scout: 0.2, zigzag: 0.25, gunner: 0.3, kamikaze: 0.25 },
    background: ['#120407', '#3a0d18'],
    boss: 'flagship',
  },
  {
    id: 4,
    name: 'Centura de asteroizi',
    intro: 'Asteroizi grei printre nave inamice. Distruge 35.',
    goal: 35,
    spawnEvery: 0.85,
    spawnMin: 0.55,
    mix: { asteroid: 0.45, scout: 0.2, zigzag: 0.2, gunner: 0.15 },
    background: ['#0d0a06', '#2b2112'],
  },
  {
    id: 5,
    name: 'Roiul',
    intro: 'Nave care se despart în două, tancuri blindate și kamikaze. Distruge 40.',
    goal: 40,
    spawnEvery: 0.8,
    spawnMin: 0.5,
    mix: { splitter: 0.35, kamikaze: 0.3, zigzag: 0.2, tank: 0.15 },
    background: ['#03100f', '#083330'],
  },
  {
    id: 6,
    name: 'Dreadnought',
    intro: 'Toată flota inamică. Distruge 40, apoi doboară Dreadnought-ul.',
    goal: 40,
    spawnEvery: 0.75,
    spawnMin: 0.45,
    mix: { tank: 0.2, gunner: 0.2, kamikaze: 0.2, splitter: 0.2, zigzag: 0.2 },
    background: ['#0a0414', '#2a0f45'],
    boss: 'dreadnought',
  },
];

// Ultimul nivel deblocat, calculat și din nivelurile terminate: cine a terminat ultimul nivel
// înainte să apară altele noi primește următorul nivel deblocat, deși valoarea salvată e mai mică.
export function unlockedFrom(stored, isCompleted) {
  let unlocked = Math.max(1, Math.min(stored, LEVELS.length));
  while (unlocked < LEVELS.length && isCompleted(unlocked)) unlocked++;
  return unlocked;
}

// Modul infinit: valuri de câte waveGoal nave, tot mai dese și mai rapide, până pierzi toate viețile.
// Valul n folosește inamicii nivelului n (de la valul 6, toată flota); la fiecare al bossEvery-lea val apare un boss.
export const ENDLESS = {
  id: 'infinit',
  name: 'Mod infinit',
  intro: 'Valuri fără sfârșit, tot mai grele, cu un boss la fiecare al 5-lea val. Scorul devine credite.',
  waveGoal: 20,
  bossEvery: 5,
  background: ['#03060d', '#0e1838'],
};

export function endlessWave(wave) {
  const bossCount = wave / ENDLESS.bossEvery;
  return {
    goal: ENDLESS.waveGoal,
    mix: LEVELS[Math.min(wave, LEVELS.length) - 1].mix,
    spawnEvery: Math.max(0.4, 1 - (wave - 1) * 0.06),
    spawnMin: Math.max(0.28, 0.65 - (wave - 1) * 0.04),
    speedMul: Math.min(1.9, 1 + (wave - 1) * 0.07),
    // Boss-ii alternează, iar de la valul 10 au tot mai multă viață.
    boss: Number.isInteger(bossCount) ? (bossCount % 2 ? 'flagship' : 'dreadnought') : null,
    bossHpMul: 1 + Math.floor(wave / 10) * 0.5,
  };
}
