// Tipurile de nave inamice. speed în px/s, fireEvery în secunde.
export const ENEMY_TYPES = {
  scout:    { hp: 1, speed: 120, radius: 16, points: 100, color: '#ff4d6d' },
  zigzag:   { hp: 1, speed: 135, radius: 15, points: 150, color: '#c77dff', amplitude: 90, frequency: 2.4 },
  gunner:   { hp: 3, speed: 70,  radius: 20, points: 250, color: '#ff9f1c', fireEvery: 1.8 },
  kamikaze: { hp: 1, speed: 210, radius: 13, points: 200, color: '#ffd60a', turnRate: 1.6 },
};

export const BOSS = {
  hp: 60,
  radius: 56,
  points: 5000,
  color: '#ff006e',
  speed: 110,
  fireEvery: 1.7,
};

// goal = nave distruse necesare; spawnEvery scade spre spawnMin pe măsură ce avansezi în nivel.
export const LEVELS = [
  {
    id: 1,
    name: 'Patrula de frontieră',
    intro: 'Nave de recunoaștere. Distruge 15 înainte să treacă de tine.',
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
    boss: true,
  },
];
