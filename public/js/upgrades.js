// Upgrade-urile navei, cumpărate cu credite (fiecare punct câștigat într-un nivel = 1 credit).
// values[n] = valoarea la nivelul de upgrade n; costs[n] = prețul pentru a trece de la n la n+1.
// Fișierul e importat și de server, deci conține doar date și funcții pure.
export const UPGRADES = [
  {
    id: 'fireRate',
    name: 'Tun rapid',
    description: 'Trage mai des.',
    costs: [1500, 4000, 9000],
    values: [0.17, 0.145, 0.12, 0.1],
    format: (v) => `${(1 / v).toFixed(1)} focuri/s`,
  },
  {
    id: 'speed',
    name: 'Motoare',
    description: 'Nava se mișcă mai repede.',
    costs: [1000, 3000, 7000],
    values: [330, 370, 410, 450],
    format: (v) => `viteză ${v}`,
  },
  {
    id: 'armor',
    name: 'Blindaj',
    description: 'Începi fiecare nivel cu mai multe vieți.',
    costs: [3000, 8000],
    values: [3, 4, 5],
    format: (v) => `${v} vieți`,
  },
  {
    id: 'shield',
    name: 'Scut energetic',
    description: 'Absoarbe lovituri la începutul fiecărui nivel.',
    costs: [2500, 6000, 12000],
    values: [0, 1, 2, 3],
    format: (v) => (v ? `${v} ${v === 1 ? 'lovitură' : 'lovituri'}` : 'fără scut'),
  },
  {
    id: 'damage',
    name: 'Proiectile grele',
    description: 'Fiecare glonț face mai mult damage.',
    costs: [4000, 10000],
    values: [1, 2, 3],
    format: (v) => `damage ×${v}`,
  },
  {
    id: 'powerTime',
    name: 'Amplificator',
    description: 'Focul multiplicat (III) durează mai mult.',
    costs: [1500, 4000],
    values: [10, 14, 18],
    format: (v) => `${v} s`,
  },
];

export const maxLevel = (upgrade) => upgrade.costs.length;

export function upgradeLevel(upgrades, id) {
  const upgrade = UPGRADES.find((u) => u.id === id);
  return Math.max(0, Math.min(maxLevel(upgrade), Math.floor(upgrades?.[id] ?? 0)));
}

// Statisticile navei pentru jocul propriu-zis.
export function shipStats(upgrades = {}) {
  const value = (id) => UPGRADES.find((u) => u.id === id).values[upgradeLevel(upgrades, id)];
  return {
    fireCooldown: value('fireRate'),
    speed: value('speed'),
    lives: value('armor'),
    shield: value('shield'),
    damage: value('damage'),
    powerTime: value('powerTime'),
  };
}
