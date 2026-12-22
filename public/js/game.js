import { ENEMY_TYPES, BOSSES, LEVELS, ENDLESS, endlessWave } from './levels.js';
import { shipStats } from './upgrades.js';

// Lumea jocului are lățime fixă; canvas-ul se scalează pe ecran.
// Înălțimea e 720 pe ecrane late și crește pe telefoane (până la MAX_H), ca jocul să umple ecranul.
export const W = 480;
const MIN_H = 720;
const MAX_H = 1104; // 2.3 × W, la fel ca max-height din .stage
let H = MIN_H;

// Viteza, cadența, viețile, scutul, damage-ul și durata power-up-ului vin din upgrade-uri (upgrades.js).
const BULLET_SPEED = 620;
const MAX_LIVES = 6;
const INVULN_TIME = 2;
const MAX_SHOTS = 9; // 1 → 3 → 9: fiecare power-up „III” triplează gloanțele
const LIFE_BONUS = 500;

const rand = (min, max) => min + Math.random() * (max - min);
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const hits = (a, b, extra = 0) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < (a.r + b.r + extra) ** 2;
const fmt = (n) => n.toLocaleString('ro-RO');

function pickWeighted(mix) {
  let roll = Math.random() * Object.values(mix).reduce((a, b) => a + b, 0);
  for (const [key, weight] of Object.entries(mix)) {
    roll -= weight;
    if (roll <= 0) return key;
  }
  return Object.keys(mix)[0];
}

export class Game {
  constructor(canvas, { sfx, onEnd, onPauseChange, onError }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sfx = sfx;
    this.onEnd = onEnd;
    this.onPauseChange = onPauseChange;
    this.onError = onError;
    this.keys = new Set();
    this.pointer = null;
    this.autoFire = true; // false: pe touch, nava trage doar cât e apăsat butonul de foc
    this.fireHeld = false;
    this.raf = 0;
    this.stars = Array.from({ length: 110 }, (_, i) => ({
      x: Math.random() * W,
      y: Math.random() * H,
      layer: i % 3,
    }));

    this.onKeyDown = this.onKeyDown.bind(this);
    this.onKeyUp = this.onKeyUp.bind(this);
    this.onPointer = this.onPointer.bind(this);
    this.onPointerUp = this.onPointerUp.bind(this);
    this.onBlur = () => this.setPaused(true);
    this.frame = this.frame.bind(this);

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    canvas.addEventListener('pointerdown', this.onPointer);
    canvas.addEventListener('pointermove', this.onPointer);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
  }

  // ── Ciclu de viață ─────────────────────────────────────────────────────────

  start(levelId, upgrades = {}) {
    this.endless = levelId === ENDLESS.id;
    this.level = this.endless ? null : LEVELS.find((l) => l.id === levelId);
    this.stats = shipStats(upgrades);
    this.speedMul = 1 + (levelId - 1) * 0.08;
    const { lives, shield } = this.stats;
    this.player = { x: W / 2, y: H - 90, r: 15, lives, shield, cooldown: 0, invuln: 1.5, triple: 0, shots: 1 };
    this.bullets = [];
    this.enemies = [];
    this.enemyBullets = [];
    this.particles = [];
    this.powerups = [];
    this.texts = [];
    this.score = 0;
    this.kills = 0;
    this.waveKills = 0; // nave distruse în valul curent; la nivelurile normale e egal cu kills
    this.escaped = 0;
    this.time = 0;
    this.spawnTimer = 0.6;
    this.boss = null;
    this.shake = 0;
    this.flash = 0;
    this.state = 'intro';
    this.endTimer = 0;
    this.result = null;
    this.ended = false;
    this.crashed = false;
    this.paused = false;
    this.keys.clear();
    this.fireHeld = false;
    if (this.endless) {
      this.startWave(1);
      this.showBanner('MOD INFINIT', 'Valul 1', 2.4);
    } else {
      this.showBanner(`NIVELUL ${levelId}`, this.level.name, 2.4);
    }

    cancelAnimationFrame(this.raf);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  // În modul infinit, this.level descrie valul curent (goal, mix, spawn, boss), ca restul motorului să rămână la fel.
  startWave(wave) {
    this.wave = wave;
    this.waveKills = 0;
    this.boss = null;
    this.level = { ...ENDLESS, ...endlessWave(wave) };
    this.speedMul = this.level.speedMul;
    this.spawnTimer = 1;
    if (wave > 1) this.showBanner(`VALUL ${wave}`, this.level.boss ? 'Boss la final!' : '', 1.8);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    this.resizeObserver.disconnect();
  }

  setPaused(paused) {
    if (!this.level || this.state === 'ending' || this.paused === paused) return;
    this.paused = paused;
    this.keys.clear();
    this.pointer = null;
    this.fireHeld = false;
    this.last = performance.now();
    this.onPauseChange?.(paused);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.scale = this.canvas.width / W;

    // La schimbarea înălțimii (rotire, bara browserului), nava și stelele se mută proporțional.
    const newH = Math.round(clamp((W * rect.height) / rect.width, MIN_H, MAX_H));
    if (newH === H) return;
    for (const s of this.stars) s.y = (s.y / H) * newH;
    if (this.player) this.player.y += newH - H;
    H = newH;
  }

  // ── Input ──────────────────────────────────────────────────────────────────

  onKeyDown(e) {
    if (!this.level) return;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) e.preventDefault();
    if (e.code === 'KeyP' || e.code === 'Escape') {
      if (!e.repeat) this.setPaused(!this.paused);
      return;
    }
    this.keys.add(e.code);
  }

  onKeyUp(e) {
    this.keys.delete(e.code);
  }

  onPointer(e) {
    // Se urmărește un singur deget, ca butonul de foc să poată fi ținut apăsat cu altul.
    if (e.type === 'pointermove' && this.pointer?.id !== e.pointerId) return;
    if (this.paused) return;
    const rect = this.canvas.getBoundingClientRect();
    // Nava stă puțin deasupra degetului, ca să rămână vizibilă pe touch.
    const offset = e.pointerType === 'touch' ? 70 : 0;
    this.pointer = {
      id: e.pointerId,
      x: ((e.clientX - rect.left) / rect.width) * W,
      y: ((e.clientY - rect.top) / rect.height) * H - offset,
    };
    if (e.type === 'pointerdown') this.canvas.setPointerCapture?.(e.pointerId);
  }

  onPointerUp(e) {
    if (this.pointer?.id === e.pointerId) this.pointer = null;
  }

  setFireHeld(held) {
    this.fireHeld = held && !this.paused;
  }

  // ── Bucla principală ───────────────────────────────────────────────────────

  frame(now) {
    // Următorul frame se programează primul, ca o eroare să nu oprească bucla (ecran negru).
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min((now - this.last) / 1000, 1 / 30);
    this.last = now;
    try {
      if (!this.paused) this.update(dt);
      this.render();
    } catch (err) {
      if (this.crashed) return;
      this.crashed = true;
      console.error(err);
      cancelAnimationFrame(this.raf);
      this.onError?.(err);
    }
  }

  update(dt) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 30);
    this.flash = Math.max(0, this.flash - dt * 2);
    if (this.banner) {
      this.banner.t -= dt;
      if (this.banner.t <= 0) this.banner = null;
    }
    if (this.state === 'intro' && !this.banner) this.state = 'playing';

    this.updateStars(dt);
    if (this.state !== 'ending' || this.player.lives > 0) this.updatePlayer(dt);
    if (this.state === 'playing') this.updateSpawning(dt);
    this.updateEnemies(dt);
    if (this.boss) this.updateBoss(dt);
    this.updateProjectiles(dt);
    this.updatePowerups(dt);
    this.collide();
    this.updateParticles(dt);
    this.checkLevelEnd(dt);
  }

  updateStars(dt) {
    for (const s of this.stars) {
      s.y += (30 + s.layer * 45) * dt * (this.boss ? 1.6 : 1);
      if (s.y > H) {
        s.y = 0;
        s.x = Math.random() * W;
      }
    }
  }

  updatePlayer(dt) {
    const p = this.player;
    if (this.state === 'ending' && this.result?.completed) {
      // Nava pleacă în sus la finalul nivelului.
      p.y -= 420 * dt * Math.min(1, this.endTimer);
      return;
    }
    let dx = 0;
    let dy = 0;
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) dx -= 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) dx += 1;
    if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) dy -= 1;
    if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) dy += 1;
    if (dx && dy) {
      dx *= Math.SQRT1_2;
      dy *= Math.SQRT1_2;
    }
    const speed = this.stats.speed;
    p.x += dx * speed * dt;
    p.y += dy * speed * dt;

    if (this.pointer) {
      const tx = this.pointer.x - p.x;
      const ty = this.pointer.y - p.y;
      const dist = Math.hypot(tx, ty);
      const step = Math.min(dist, speed * 1.6 * dt);
      if (dist > 0.5) {
        p.x += (tx / dist) * step;
        p.y += (ty / dist) * step;
      }
    }
    p.x = clamp(p.x, p.r + 4, W - p.r - 4);
    p.y = clamp(p.y, H * 0.42, H - p.r - 14);
    p.invuln = Math.max(0, p.invuln - dt);
    p.triple = Math.max(0, p.triple - dt);
    if (p.triple === 0) p.shots = 1;
    p.cooldown -= dt;

    const firing = this.keys.has('Space') || this.keys.has('KeyJ') || this.fireHeld || (this.autoFire && this.pointer);
    if (firing && p.cooldown <= 0 && this.state !== 'ending') {
      p.cooldown = this.stats.fireCooldown;
      // Gloanțele se împrăștie în evantai, 0.08 rad între ele.
      for (let i = 0; i < p.shots; i++) {
        const a = (i - (p.shots - 1) / 2) * 0.08;
        this.bullets.push({ x: p.x, y: p.y - 20, vx: Math.sin(a) * BULLET_SPEED, vy: -Math.cos(a) * BULLET_SPEED, r: 4 });
      }
      this.sfx.play('shoot');
    }
  }

  updateSpawning(dt) {
    if (this.waveKills >= this.level.goal || this.boss) return;
    this.spawnTimer -= dt;
    if (this.spawnTimer > 0) return;
    const progress = this.waveKills / this.level.goal;
    this.spawnTimer = this.level.spawnEvery + (this.level.spawnMin - this.level.spawnEvery) * progress;
    this.spawnEnemy(pickWeighted(this.level.mix));
  }

  spawnEnemy(type, x, y = -30) {
    const t = ENEMY_TYPES[type];
    const margin = t.radius + 10 + (t.amplitude ?? 0);
    const e = {
      type,
      ...t,
      speed: t.speed * this.speedMul * rand(0.9, 1.15),
      x: x ?? rand(margin, W - margin),
      y,
      t: Math.random() * Math.PI * 2,
      angle: Math.PI / 2,
      fireTimer: t.fireEvery ? rand(0.6, t.fireEvery) : 0,
      hit: 0,
      r: t.radius,
      vx: 0,
    };
    if (type === 'asteroid') {
      // Asteroizii au mărimi și forme diferite; cei mari rezistă mai mult.
      e.r = rand(18, 32);
      e.hp = Math.round(e.r / 7);
      e.points = Math.round(e.r * 5);
      e.vx = rand(-35, 35);
      e.spin = rand(-1.6, 1.6);
      e.shape = Array.from({ length: 10 }, () => rand(0.72, 1.08));
    }
    e.baseX = e.x;
    this.enemies.push(e);
    return e;
  }

  updateEnemies(dt) {
    const p = this.player;
    for (const e of this.enemies) {
      e.t += dt;
      e.hit = Math.max(0, e.hit - dt);
      switch (e.type) {
        case 'zigzag':
          e.x = e.baseX + Math.sin(e.t * e.frequency) * e.amplitude;
          e.y += e.speed * dt;
          break;
        case 'kamikaze': {
          if (e.y < p.y - 80) {
            const desired = Math.atan2(p.y - e.y, p.x - e.x);
            const diff = Math.atan2(Math.sin(desired - e.angle), Math.cos(desired - e.angle));
            e.angle += clamp(diff, -e.turnRate * dt, e.turnRate * dt);
          }
          e.x += Math.cos(e.angle) * e.speed * dt;
          e.y += Math.sin(e.angle) * e.speed * dt;
          break;
        }
        default:
          e.y += e.speed * dt;
          e.x += e.vx * dt;
          // Navele cu deplasare laterală (mini, asteroizi) ricoșează din margini.
          if ((e.x < e.r && e.vx < 0) || (e.x > W - e.r && e.vx > 0)) e.vx = -e.vx;
      }
      if (e.fireEvery && this.state === 'playing' && e.y > 20 && e.y < H * 0.7) {
        e.fireTimer -= dt;
        if (e.fireTimer <= 0) {
          e.fireTimer = e.fireEvery * rand(0.85, 1.2);
          const spreads = e.spread ? [-e.spread, 0, e.spread] : [0];
          for (const s of spreads) this.fireAt(e.x, e.y + e.r, 230 * this.speedMul, s);
          this.sfx.play('enemyShoot');
        }
      }
    }

    // Navele care trec de tine dispar fără penalizare.
    for (const e of this.enemies) {
      if (e.y > H + e.r + 10 || e.x < -60 || e.x > W + 60) {
        e.dead = true;
        if (this.state !== 'ending') this.escaped++;
      }
    }
    this.enemies = this.enemies.filter((e) => !e.dead);
  }

  fireAt(x, y, speed, spread) {
    const p = this.player;
    const angle = Math.atan2(p.y - y, p.x - x) + spread;
    this.enemyBullets.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, r: 5 });
  }

  spawnBoss() {
    const config = BOSSES[this.level.boss];
    const hp = Math.round(config.hp * (this.level.bossHpMul ?? 1));
    this.boss = { ...config, hp, maxHp: hp, x: W / 2, y: -100, r: config.radius, t: 0, fireTimer: 2.2, pattern: 0, minionTimer: 4, hit: 0, entering: true };
    this.showBanner('ATENȚIE!', `${config.name} se apropie`, 2.4);
    this.sfx.play('warning');
  }

  updateBoss(dt) {
    const b = this.boss;
    b.hit = Math.max(0, b.hit - dt);
    if (b.dead) return;
    if (b.entering) {
      b.y += 70 * dt;
      if (b.y >= 130) b.entering = false;
      return;
    }
    b.t += dt;
    const enraged = b.hp < b.maxHp / 2;
    b.x = W / 2 + Math.sin(b.t * (enraged ? 1.05 : 0.7)) * (W / 2 - 80);
    b.y = 130 + Math.sin(b.t * 1.3) * 18;

    b.fireTimer -= dt;
    if (b.fireTimer <= 0) {
      b.fireTimer = b.fireEvery * (enraged ? 0.75 : 1);
      const pattern = b.patterns[b.pattern % b.patterns.length];
      if (pattern === 'spread') {
        const count = enraged ? 7 : 5;
        for (let i = 0; i < count; i++) {
          const a = Math.PI / 2 + ((i - (count - 1) / 2) * Math.PI) / 14;
          this.enemyBullets.push({ x: b.x, y: b.y + 40, vx: Math.cos(a) * 210, vy: Math.sin(a) * 210, r: 6 });
        }
      } else if (pattern === 'ring') {
        // Inel complet de gloanțe, rotit la fiecare salvă.
        const count = enraged ? 14 : 10;
        for (let i = 0; i < count; i++) {
          const a = b.t + (i / count) * Math.PI * 2;
          this.enemyBullets.push({ x: b.x, y: b.y, vx: Math.cos(a) * 165, vy: Math.sin(a) * 165, r: 5 });
        }
      } else {
        for (const s of [-0.18, 0, 0.18]) this.fireAt(b.x, b.y + 40, 290, s);
      }
      b.pattern++;
      this.sfx.play('enemyShoot');
    }

    if (enraged) {
      // La jumătatea luptei nava-amiral lasă o viață, ca faza a doua să fie jucabilă.
      if (!b.droppedLife) {
        b.droppedLife = true;
        this.powerups.push({ x: b.x, y: b.y + 50, r: 12, type: 'life', t: 0 });
      }
      b.minionTimer -= dt;
      if (b.minionTimer <= 0) {
        b.minionTimer = 4.5;
        this.spawnEnemy(b.minion, b.x - 50, b.y);
        this.spawnEnemy(b.minion, b.x + 50, b.y);
      }
    }
  }

  updateProjectiles(dt) {
    const offscreen = (o) => o.y < -20 || o.y > H + 20 || o.x < -20 || o.x > W + 20;
    for (const list of [this.bullets, this.enemyBullets]) {
      for (const o of list) {
        o.x += o.vx * dt;
        o.y += o.vy * dt;
      }
    }
    this.bullets = this.bullets.filter((o) => !o.dead && !offscreen(o));
    this.enemyBullets = this.enemyBullets.filter((o) => !o.dead && !offscreen(o));
  }

  updatePowerups(dt) {
    for (const u of this.powerups) {
      u.y += 90 * dt;
      u.t += dt;
    }
    this.powerups = this.powerups.filter((u) => !u.dead && u.y < H + 20);
  }

  collide() {
    const p = this.player;

    for (const b of this.bullets) {
      for (const e of this.enemies) {
        if (e.dead || !hits(b, e)) continue;
        b.dead = true;
        e.hp -= this.stats.damage;
        e.hit = 0.08;
        if (e.hp <= 0) this.killEnemy(e);
        else this.burst(b.x, b.y, e.color, 4, 80);
        break;
      }
      const boss = this.boss;
      if (!b.dead && boss && !boss.dead && !boss.entering && hits(b, boss, -8)) {
        b.dead = true;
        boss.hp -= this.stats.damage;
        boss.hit = 0.06;
        this.score += 10;
        this.burst(b.x, b.y, '#ffffff', 3, 90);
        if (boss.hp <= 0) this.killBoss();
      }
    }

    if (this.state === 'ending' || p.invuln > 0) return;

    for (const o of this.enemyBullets) {
      if (hits(o, p, -4)) {
        o.dead = true;
        return this.hitPlayer();
      }
    }
    for (const e of this.enemies) {
      if (!e.dead && hits(e, p, -4)) {
        this.killEnemy(e, false);
        return this.hitPlayer();
      }
    }
    if (this.boss && !this.boss.dead && hits(this.boss, p, -12)) return this.hitPlayer();

    for (const u of this.powerups) {
      if (!u.dead && hits(u, p, 6)) {
        u.dead = true;
        this.applyPowerup(u);
      }
    }
  }

  killEnemy(e, scored = true) {
    e.dead = true;
    this.burst(e.x, e.y, e.color, 18, 220);
    this.sfx.play('boom');
    if (!scored) return;
    this.kills++;
    this.waveKills++;
    this.score += e.points;
    this.floatText(e.x, e.y, `+${e.points}`, e.color);
    if (e.splitsInto) {
      for (const dir of [-1, 1]) this.spawnEnemy(e.splitsInto, e.x + dir * 12, e.y).vx = dir * 70;
    }
    const dropChance = e.type === 'gunner' || e.type === 'tank' ? 0.22 : 0.07;
    if (Math.random() < dropChance) {
      this.powerups.push({ x: e.x, y: e.y, r: 12, type: this.pickPowerup(), t: 0 });
    }
  }

  killBoss() {
    const b = this.boss;
    b.dead = true;
    this.score += b.points;
    this.floatText(b.x, b.y, `+${fmt(b.points)}`, b.color);
    for (let i = 0; i < 6; i++) this.burst(b.x + rand(-50, 50), b.y + rand(-30, 30), i % 2 ? b.color : '#ffd60a', 30, 320);
    this.enemyBullets = [];
    for (const e of this.enemies) this.killEnemy(e, false);
    this.shake = 22;
    this.sfx.play('bigBoom');
  }

  hitPlayer() {
    const p = this.player;
    if (p.shield > 0) {
      p.shield--;
      p.invuln = 1;
      this.shake = 6;
      this.burst(p.x, p.y, '#5ce1ff', 14, 160);
      this.floatText(p.x, p.y - 30, 'SCUT', '#5ce1ff');
      return this.sfx.play('shield');
    }
    p.lives--;
    p.invuln = INVULN_TIME;
    p.triple = 0;
    p.shots = 1;
    this.shake = 14;
    this.burst(p.x, p.y, '#5ce1ff', 22, 240);
    this.sfx.play('hit');
    if (p.lives <= 0) {
      this.burst(p.x, p.y, '#ffffff', 40, 360);
      this.sfx.play('bigBoom');
      this.finish(false);
    }
  }

  // Power-up-ul negativ („single”) apare mai des cât timp ai focul multiplicat.
  pickPowerup() {
    const p = this.player;
    const roll = Math.random();
    const singleChance = p.shots > 1 ? 0.4 : 0.15;
    if (roll < singleChance) return 'single';
    if (p.lives < MAX_LIVES && roll < singleChance + 0.25) return 'life';
    return 'triple';
  }

  applyPowerup(u) {
    const p = this.player;
    if (u.type === 'life') {
      p.lives = Math.min(MAX_LIVES, p.lives + 1);
      this.floatText(p.x, p.y - 30, '+1 VIAȚĂ', '#52ffa8');
    } else if (u.type === 'triple') {
      p.shots = Math.min(MAX_SHOTS, p.shots * 3);
      p.triple = this.stats.powerTime;
      this.floatText(p.x, p.y - 30, `FOC ×${p.shots}`, '#5ce1ff');
    } else {
      const lost = p.shots > 1;
      p.shots = 1;
      p.triple = 0;
      this.floatText(p.x, p.y - 30, lost ? 'FOC SIMPLU!' : 'BLOCAT', '#ff3b3b');
      this.flash = 0.5;
      return this.sfx.play('malus');
    }
    this.sfx.play('power');
  }

  checkLevelEnd(dt) {
    if (this.state === 'ending') {
      this.endTimer += dt;
      if (this.endTimer >= 2.2 && !this.ended) {
        this.ended = true;
        this.onEnd?.(this.result);
      }
      return;
    }
    if (this.state !== 'playing' || this.waveKills < this.level.goal || this.enemies.length) return;
    // Modul infinit nu se termină cu victorie: după fiecare val (și boss) urmează altul.
    const done = () => (this.endless ? this.startWave(this.wave + 1) : this.finish(true));
    if (!this.level.boss) return done();
    if (!this.boss) return this.spawnBoss();
    if (this.boss.dead && this.particles.length < 40) done();
  }

  finish(completed) {
    this.state = 'ending';
    this.endTimer = 0;
    this.ended = false;
    const bonus = completed ? this.player.lives * LIFE_BONUS : 0;
    this.score += bonus;
    this.result = { level: this.level.id, endless: this.endless, wave: this.wave, completed, score: this.score, bonus, kills: this.kills, escaped: this.escaped };
    if (completed) {
      this.showBanner('NIVEL COMPLET!', bonus ? `Bonus vieți: +${fmt(bonus)}` : '', 3);
      this.sfx.play('win');
    } else {
      this.showBanner('NAVA DISTRUSĂ', this.endless ? `Ai rezistat până la valul ${this.wave}` : '', 3);
      setTimeout(() => this.sfx.play('lose'), 400);
    }
  }

  // ── Efecte ─────────────────────────────────────────────────────────────────

  showBanner(title, subtitle, duration) {
    this.banner = { title, subtitle, t: duration, duration };
  }

  floatText(x, y, text, color) {
    this.texts.push({ x, y, text, color, life: 1 });
  }

  burst(x, y, color, count, speed) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = rand(0.2, 1) * speed;
      const life = rand(0.35, 0.9);
      this.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, color, size: rand(1.5, 3.5) });
    }
  }

  updateParticles(dt) {
    for (const q of this.particles) {
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      q.vx *= 0.97;
      q.vy *= 0.97;
      q.life -= dt;
    }
    this.particles = this.particles.filter((q) => q.life > 0);
    for (const t of this.texts) {
      t.y -= 40 * dt;
      t.life -= dt;
    }
    this.texts = this.texts.filter((t) => t.life > 0);
  }

  // ── Desenare ───────────────────────────────────────────────────────────────

  render() {
    const ctx = this.ctx;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    const [top, bottom] = this.level.background;
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, top);
    bg.addColorStop(1, bottom);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    for (const s of this.stars) {
      ctx.fillStyle = ['rgba(255,255,255,0.35)', 'rgba(200,220,255,0.6)', '#ffffff'][s.layer];
      const size = 1 + s.layer * 0.6;
      ctx.fillRect(s.x, s.y, size, size * (this.boss ? 3 : 1));
    }

    ctx.save();
    if (this.shake > 0) ctx.translate(rand(-1, 1) * this.shake * 0.5, rand(-1, 1) * this.shake * 0.5);

    for (const u of this.powerups) this.drawPowerup(u);
    for (const e of this.enemies) this.drawEnemy(e);
    if (this.boss && !this.boss.dead) this.drawBoss(this.boss);

    ctx.fillStyle = '#9ff7ff';
    ctx.shadowColor = '#00e5ff';
    ctx.shadowBlur = 10;
    for (const b of this.bullets) {
      // Gloanțele din evantai sunt înclinate pe direcția de zbor.
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(Math.atan2(b.vx, -b.vy));
      ctx.fillRect(-2, -8, 4, 14);
      ctx.restore();
    }
    ctx.fillStyle = '#ff5d8f';
    ctx.shadowColor = '#ff006e';
    for (const o of this.enemyBullets) {
      ctx.beginPath();
      ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    const p = this.player;
    const visible = !(this.state === 'ending' && !this.result?.completed);
    if (visible && (p.invuln <= 0 || Math.floor(this.time * 14) % 2 === 0)) this.drawPlayer(p);

    ctx.globalCompositeOperation = 'lighter';
    for (const q of this.particles) {
      ctx.globalAlpha = q.life / q.max;
      ctx.fillStyle = q.color;
      ctx.fillRect(q.x - q.size / 2, q.y - q.size / 2, q.size, q.size);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    ctx.font = '700 15px "Orbitron", sans-serif';
    ctx.textAlign = 'center';
    for (const t of this.texts) {
      ctx.globalAlpha = Math.min(1, t.life * 1.5);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    if (this.flash > 0) {
      ctx.fillStyle = `rgba(255, 40, 80, ${this.flash * 0.25})`;
      ctx.fillRect(0, H - 60, W, 60);
    }

    this.drawHud();
    if (this.banner) this.drawBanner();
    if (this.paused) this.drawPaused();
  }

  drawPlayer(p) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(p.x, p.y);

    const flame = 12 + Math.sin(this.time * 45) * 4;
    const fg = ctx.createLinearGradient(0, 10, 0, 16 + flame);
    fg.addColorStop(0, '#fff3b0');
    fg.addColorStop(0.4, '#ff9f1c');
    fg.addColorStop(1, 'rgba(255, 60, 0, 0)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(-6, 10);
    ctx.lineTo(0, 16 + flame);
    ctx.lineTo(6, 10);
    ctx.fill();

    ctx.shadowColor = '#00e5ff';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#e8fbff';
    ctx.beginPath();
    ctx.moveTo(0, -24);
    ctx.lineTo(7, -6);
    ctx.lineTo(20, 10);
    ctx.lineTo(8, 13);
    ctx.lineTo(0, 9);
    ctx.lineTo(-8, 13);
    ctx.lineTo(-20, 10);
    ctx.lineTo(-7, -6);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#00b4d8';
    ctx.beginPath();
    ctx.moveTo(-20, 10);
    ctx.lineTo(-10, 2);
    ctx.lineTo(-8, 13);
    ctx.moveTo(20, 10);
    ctx.lineTo(10, 2);
    ctx.lineTo(8, 13);
    ctx.fill();

    ctx.fillStyle = p.shots > 1 ? '#52ffa8' : '#00f5d4';
    ctx.beginPath();
    ctx.ellipse(0, -6, 3.5, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    if (p.shield > 0) {
      ctx.strokeStyle = `rgba(92, 225, 255, ${0.35 + Math.sin(this.time * 4) * 0.15})`;
      ctx.lineWidth = 1.5 + p.shield;
      ctx.beginPath();
      ctx.arc(0, -2, 30, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawEnemy(e) {
    if (e.type === 'asteroid') return this.drawAsteroid(e);
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.rotate(e.type === 'kamikaze' ? e.angle - Math.PI / 2 : 0);
    ctx.fillStyle = e.hit > 0 ? '#ffffff' : e.color;
    ctx.shadowColor = e.color;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    switch (e.type) {
      case 'scout':
        ctx.moveTo(0, 18);
        ctx.lineTo(15, -4);
        ctx.lineTo(8, -14);
        ctx.lineTo(0, -8);
        ctx.lineTo(-8, -14);
        ctx.lineTo(-15, -4);
        break;
      case 'zigzag':
        ctx.moveTo(0, 16);
        ctx.lineTo(8, 0);
        ctx.lineTo(18, -10);
        ctx.lineTo(6, -8);
        ctx.lineTo(0, -16);
        ctx.lineTo(-6, -8);
        ctx.lineTo(-18, -10);
        ctx.lineTo(-8, 0);
        break;
      case 'gunner':
        ctx.moveTo(-12, 18);
        ctx.lineTo(12, 18);
        ctx.lineTo(22, 4);
        ctx.lineTo(18, -14);
        ctx.lineTo(-18, -14);
        ctx.lineTo(-22, 4);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = e.hit > 0 ? '#ffffff' : '#7a3b00';
        ctx.fillRect(-14, 12, 5, 12);
        ctx.fillRect(9, 12, 5, 12);
        ctx.beginPath();
        break;
      case 'kamikaze':
        ctx.moveTo(0, 18);
        ctx.lineTo(7, -6);
        ctx.lineTo(12, -14);
        ctx.lineTo(0, -9);
        ctx.lineTo(-12, -14);
        ctx.lineTo(-7, -6);
        break;
      case 'tank':
        ctx.moveTo(-14, 22);
        ctx.lineTo(14, 22);
        ctx.lineTo(26, 8);
        ctx.lineTo(26, -12);
        ctx.lineTo(14, -22);
        ctx.lineTo(-14, -22);
        ctx.lineTo(-26, -12);
        ctx.lineTo(-26, 8);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = e.hit > 0 ? '#ffffff' : '#1d3f73';
        ctx.fillRect(-20, -6, 40, 6);
        ctx.fillRect(-3, 14, 6, 16);
        ctx.fillRect(-15, 12, 5, 12);
        ctx.fillRect(10, 12, 5, 12);
        ctx.beginPath();
        break;
      case 'splitter':
        ctx.moveTo(0, 20);
        ctx.lineTo(18, 0);
        ctx.lineTo(0, -18);
        ctx.lineTo(-18, 0);
        ctx.closePath();
        ctx.fill();
        // Linia de despărțire: nava se rupe în două la distrugere.
        ctx.strokeStyle = 'rgba(10, 10, 30, 0.8)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, -18);
        ctx.lineTo(0, 20);
        ctx.stroke();
        ctx.beginPath();
        break;
      case 'mini':
        ctx.moveTo(0, 11);
        ctx.lineTo(9, -6);
        ctx.lineTo(0, -2);
        ctx.lineTo(-9, -6);
        break;
    }
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    if (e.type !== 'mini') {
      const big = e.type === 'gunner' || e.type === 'tank';
      ctx.fillStyle = 'rgba(10, 10, 30, 0.75)';
      ctx.beginPath();
      ctx.arc(0, big ? 0 : 2, big ? 6 : 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawAsteroid(e) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.rotate(e.t * e.spin);
    ctx.fillStyle = e.hit > 0 ? '#ffffff' : e.color;
    ctx.beginPath();
    e.shape.forEach((k, i) => {
      const a = (i / e.shape.length) * Math.PI * 2;
      ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * e.r * k, Math.sin(a) * e.r * k);
    });
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = 'rgba(40, 30, 20, 0.45)';
    for (const [cx, cy, cr] of [[-0.3, -0.2, 0.22], [0.35, 0.25, 0.16], [0.05, 0.45, 0.12]]) {
      ctx.beginPath();
      ctx.arc(cx * e.r, cy * e.r, cr * e.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawBoss(b) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(b.x, b.y);
    const size = b.radius / BOSSES.flagship.radius;
    ctx.scale(size, size);
    const enraged = b.hp < b.maxHp / 2;
    const body = b.hit > 0 ? '#ffffff' : enraged && Math.floor(this.time * 6) % 2 ? '#ff4d6d' : b.color;
    ctx.shadowColor = b.color;
    ctx.shadowBlur = 24;

    ctx.fillStyle = b.hull;
    ctx.beginPath();
    ctx.moveTo(-80, -10);
    ctx.lineTo(-40, -30);
    ctx.lineTo(40, -30);
    ctx.lineTo(80, -10);
    ctx.lineTo(60, 20);
    ctx.lineTo(-60, 20);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.moveTo(0, 52);
    ctx.lineTo(30, 22);
    ctx.lineTo(56, 14);
    ctx.lineTo(44, -24);
    ctx.lineTo(0, -40);
    ctx.lineTo(-44, -24);
    ctx.lineTo(-56, 14);
    ctx.lineTo(-30, 22);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#1a0010';
    for (const x of [-62, -34, 34, 62]) ctx.fillRect(x - 4, 14, 8, 16);
    const core = ctx.createRadialGradient(0, 4, 2, 0, 4, 18);
    core.addColorStop(0, '#fff3b0');
    core.addColorStop(0.5, enraged ? '#ff006e' : '#ffd60a');
    core.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(0, 4, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawPowerup(u) {
    const ctx = this.ctx;
    const color = { life: '#52ffa8', triple: '#5ce1ff', single: '#ff3b3b' }[u.type];
    const pulse = 1 + Math.sin(u.t * 8) * 0.1;
    ctx.save();
    ctx.translate(u.x, u.y);
    ctx.scale(pulse, pulse);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(0, 0, u.r, 0, Math.PI * 2);
    if (u.type === 'single') {
      // Power-up negativ: plin roșu și un al doilea inel, ca să se vadă că e de evitat.
      ctx.fillStyle = 'rgba(255, 30, 30, 0.35)';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, u.r + 5, 0, Math.PI * 2);
      ctx.globalAlpha = 0.5 + Math.sin(u.t * 12) * 0.4;
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
    ctx.fillStyle = u.type === 'single' ? '#ffffff' : color;
    ctx.font = '900 13px "Orbitron", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText({ life: '+', triple: 'III', single: '1' }[u.type], 0, 1);
    ctx.restore();
  }

  drawHud() {
    const ctx = this.ctx;
    const p = this.player;
    ctx.save();
    ctx.fillStyle = 'rgba(5, 6, 20, 0.55)';
    ctx.fillRect(0, 0, W, 50);

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#7f8fb8';
    ctx.font = '600 10px "Orbitron", sans-serif';
    ctx.fillText('SCOR', 14, 16);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 18px "Orbitron", sans-serif';
    ctx.fillText(fmt(this.score), 14, 34);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#7f8fb8';
    ctx.font = '600 10px "Orbitron", sans-serif';
    ctx.fillText(this.endless ? `INFINIT · VALUL ${this.wave}` : `NIVELUL ${this.level.id}`, W / 2, 16);
    ctx.fillStyle = '#cfd8ff';
    ctx.font = '600 12px "Orbitron", sans-serif';
    const target = this.boss ? this.boss.name.toUpperCase() : `${Math.min(this.waveKills, this.level.goal)} / ${this.level.goal}`;
    ctx.fillText(target, W / 2, 34);

    for (let i = 0; i < p.lives; i++) {
      const x = W - 20 - i * 22;
      ctx.fillStyle = '#e8fbff';
      ctx.beginPath();
      ctx.moveTo(x, 24);
      ctx.lineTo(x + 8, 38);
      ctx.lineTo(x, 34);
      ctx.lineTo(x - 8, 38);
      ctx.closePath();
      ctx.fill();
    }

    // Bara de progres: nave distruse sau viața navei-amiral.
    const ratio = this.boss ? Math.max(0, this.boss.hp) / this.boss.maxHp : Math.min(1, this.waveKills / this.level.goal);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(0, 50, W, 4);
    ctx.fillStyle = this.boss ? this.boss.color : '#00e5ff';
    ctx.fillRect(0, 50, W * ratio, 4);

    ctx.textAlign = 'left';
    ctx.font = '700 11px "Orbitron", sans-serif';
    let y = 70;
    if (p.shots > 1) {
      ctx.fillStyle = '#5ce1ff';
      ctx.fillText(`FOC ×${p.shots}  ${Math.ceil(p.triple)}s`, 14, y);
      y += 18;
    }
    if (p.shield > 0) {
      ctx.fillStyle = '#a5f3ff';
      ctx.fillText(`SCUT ×${p.shield}`, 14, y);
    }
    ctx.restore();
  }

  drawBanner() {
    const ctx = this.ctx;
    const { title, subtitle, t, duration } = this.banner;
    const elapsed = duration - t;
    const alpha = Math.min(1, elapsed * 3, t * 2);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(5, 6, 20, 0.6)';
    ctx.fillRect(0, H / 2 - 60, W, 110);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = '#00e5ff';
    ctx.shadowBlur = 18;
    ctx.font = '900 34px "Orbitron", sans-serif';
    ctx.fillText(title, W / 2, H / 2 - 18);
    ctx.shadowBlur = 0;
    if (subtitle) {
      ctx.fillStyle = '#a9b8e8';
      ctx.font = '500 16px "Exo 2", sans-serif';
      ctx.fillText(subtitle, W / 2, H / 2 + 22);
    }
    ctx.restore();
  }

  drawPaused() {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(5, 6, 20, 0.6)';
    ctx.fillRect(0, 0, W, H);
  }
}
