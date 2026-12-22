// Stratul de date: aceeași interfață pentru serverul local (SQLite) și pentru Firebase.
// Ambele întorc progresul în forma
// { unlockedLevel, totalScore, credits, upgrades: { id: nivel }, endless: { bestScore, bestWave, plays },
//   levels: [{ level, unlocked, bestScore, completed, plays }] }.
import { LEVELS, unlockedFrom } from './levels.js';
import { UPGRADES, upgradeLevel } from './upgrades.js';

export const LEVEL_COUNT = LEVELS.length;
export const MAX_SCORE_PER_LEVEL = 100_000; // și plafonul de credite câștigate într-o rundă
const MAX_ENDLESS_SCORE = 1_000_000;
const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/13.5.1';
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class BackendError extends Error {}

// Contul se identifică fie prin nume de utilizator, fie prin email.
const isEmail = (id) => id.includes('@');
const validIdentifier = (id) => (isEmail(id) ? id.length <= 254 && EMAIL_RE.test(id) : USERNAME_RE.test(id));

// Numele afișat în joc și în clasament: pentru email, doar partea dinainte de „@”, ca adresa să nu fie vizibilă altor jucători.
function displayName(id) {
  if (!isEmail(id)) return id;
  const local = id.split('@')[0].replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 20);
  return local.length >= 3 ? local : `${local}-pilot`.slice(0, 20);
}

function validate(identifier, password) {
  if (!validIdentifier(identifier)) {
    throw new BackendError(
      isEmail(identifier)
        ? 'Adresa de email nu e validă.'
        : 'Numele de utilizator trebuie să aibă 3–20 caractere: litere, cifre, „_”, „.” sau „-”. Poți folosi și o adresă de email.',
    );
  }
  if (password.length < 6 || password.length > 128) {
    throw new BackendError('Parola trebuie să aibă între 6 și 128 de caractere.');
  }
}

export async function createBackend() {
  const res = await fetch('/api/config');
  if (!res.ok) throw new BackendError('Nu pot încărca configurația serverului.');
  const config = await res.json();
  return config.backend === 'firebase' ? createFirebaseBackend(config.firebase) : createLocalBackend();
}

// ── Server local (SQLite) ────────────────────────────────────────────────────

function createLocalBackend() {
  async function call(method, path, body) {
    let res;
    try {
      res = await fetch(path, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        credentials: 'same-origin',
      });
    } catch {
      throw new BackendError('Serverul nu răspunde. Verifică dacă rulează.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new BackendError(data.error || `Eroare ${res.status}`), { status: res.status });
    return data;
  }

  return {
    name: 'SQLite local',
    async restore() {
      try {
        return await call('GET', '/api/me');
      } catch (err) {
        if (err.status === 401) return null;
        throw err;
      }
    },
    register(username, password) {
      validate(username, password);
      return call('POST', '/api/register', { username, password });
    },
    login: (username, password) => call('POST', '/api/login', { username, password }),
    logout: () => call('POST', '/api/logout'),
    async saveResult(level, score, completed) {
      return (await call('POST', '/api/progress', { level, score, completed })).progress;
    },
    async saveEndless(score, wave) {
      score = Math.max(0, Math.min(MAX_ENDLESS_SCORE, Math.floor(score)));
      return (await call('POST', '/api/endless', { score, wave })).progress;
    },
    async buyUpgrade(id) {
      return (await call('POST', '/api/upgrade', { id })).progress;
    },
    async leaderboard() {
      return (await call('GET', '/api/leaderboard')).leaderboard;
    },
  };
}

// ── Firebase (Auth + Firestore) ──────────────────────────────────────────────

function emptyPlayer(username) {
  return { username, unlockedLevel: 1, totalScore: 0, credits: 0, upgrades: {}, levels: {} };
}

// Jucătorii creați înainte de hangar nu au credite: pornesc cu scorul total deja obținut.
const creditsOf = (data) => data.credits ?? data.totalScore ?? 0;
const upgradesOf = (data) => Object.fromEntries(UPGRADES.map((u) => [u.id, upgradeLevel(data.upgrades, u.id)]));

function toProgress(data) {
  const unlockedLevel = unlockedFrom(data.unlockedLevel, (n) => data.levels?.[n]?.completed);
  const levels = [];
  for (let level = 1; level <= LEVEL_COUNT; level++) {
    const l = data.levels?.[level] ?? {};
    levels.push({
      level,
      unlocked: level <= unlockedLevel,
      bestScore: l.bestScore ?? 0,
      completed: Boolean(l.completed),
      plays: l.plays ?? 0,
    });
  }
  const endless = { bestScore: data.endless?.bestScore ?? 0, bestWave: data.endless?.bestWave ?? 0, plays: data.endless?.plays ?? 0 };
  return { unlockedLevel, totalScore: data.totalScore, credits: creditsOf(data), upgrades: upgradesOf(data), endless, levels };
}

const FIREBASE_ERRORS = {
  'auth/email-already-in-use': 'Există deja un cont cu acest utilizator sau email.',
  'auth/invalid-credential': 'Utilizator sau parolă greșită.',
  'auth/invalid-login-credentials': 'Utilizator sau parolă greșită.',
  'auth/wrong-password': 'Utilizator sau parolă greșită.',
  'auth/user-not-found': 'Utilizator sau parolă greșită.',
  'auth/weak-password': 'Parola e prea slabă (minim 6 caractere).',
  'auth/too-many-requests': 'Prea multe încercări. Mai încearcă peste câteva minute.',
  'auth/network-request-failed': 'Nu mă pot conecta la Firebase. Verifică internetul.',
  'auth/operation-not-allowed': 'Autentificarea Email/Password nu e activată în Firebase Console.',
  'auth/configuration-not-found': 'Firebase Authentication nu e activat pentru acest proiect.',
  'permission-denied': 'Firestore a refuzat operația. Verifică regulile (firestore.rules).',
  unavailable: 'Firestore nu e disponibil momentan. Verifică internetul.',
};

function firebaseError(err) {
  return new BackendError(FIREBASE_ERRORS[err?.code] || err?.message || 'Eroare Firebase.');
}

async function createFirebaseBackend(firebaseConfig) {
  const [{ initializeApp }, fa, fs] = await Promise.all([
    import(`${FIREBASE_SDK}/firebase-app.js`),
    import(`${FIREBASE_SDK}/firebase-auth.js`),
    import(`${FIREBASE_SDK}/firebase-firestore.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  const auth = fa.getAuth(app);
  const db = fs.getFirestore(app);

  // Firebase cere email; un nume de utilizator devine un email intern, nefolosit pentru trimitere.
  const toEmail = (id) => (isEmail(id) ? id : `${id}@${firebaseConfig.projectId}.firebaseapp.com`).toLowerCase();
  const playerRef = (uid) => fs.doc(db, 'players', uid);

  async function loadPlayer(user) {
    const ref = playerRef(user.uid);
    const snap = await fs.getDoc(ref);
    if (snap.exists()) return snap.data();
    // Contul există în Auth, dar documentul lipsește (ex. crearea a fost întreruptă): îl refacem.
    const username = user.displayName || displayName(user.email);
    const player = emptyPlayer(username);
    await fs.setDoc(ref, { ...player, createdAt: fs.serverTimestamp(), updatedAt: fs.serverTimestamp() });
    return player;
  }

  const session = (player) => ({ user: { username: player.username }, progress: toProgress(player) });

  return {
    name: 'Firebase',
    async restore() {
      await auth.authStateReady();
      if (!auth.currentUser) return null;
      try {
        return session(await loadPlayer(auth.currentUser));
      } catch (err) {
        throw firebaseError(err);
      }
    },
    async register(username, password) {
      validate(username, password);
      try {
        const { user } = await fa.createUserWithEmailAndPassword(auth, toEmail(username), password);
        const name = displayName(username);
        await fa.updateProfile(user, { displayName: name });
        const player = emptyPlayer(name);
        await fs.setDoc(playerRef(user.uid), { ...player, createdAt: fs.serverTimestamp(), updatedAt: fs.serverTimestamp() });
        return session(player);
      } catch (err) {
        throw firebaseError(err);
      }
    },
    async login(username, password) {
      if (!validIdentifier(username)) throw new BackendError('Utilizator sau parolă greșită.');
      try {
        const { user } = await fa.signInWithEmailAndPassword(auth, toEmail(username), password);
        return session(await loadPlayer(user));
      } catch (err) {
        throw firebaseError(err);
      }
    },
    logout: () => fa.signOut(auth),
    async saveResult(level, score, completed) {
      const uid = auth.currentUser?.uid;
      if (!uid) throw new BackendError('Nu ești autentificat.');
      score = Math.max(0, Math.min(MAX_SCORE_PER_LEVEL, Math.floor(score)));
      try {
        const data = await fs.runTransaction(db, async (tx) => {
          const ref = playerRef(uid);
          const snap = await tx.get(ref);
          if (!snap.exists()) throw new BackendError('Profilul jucătorului lipsește.');
          const d = snap.data();
          if (level > unlockedFrom(d.unlockedLevel, (n) => d.levels?.[n]?.completed)) throw new BackendError('Nivelul nu e deblocat încă.');

          const prev = d.levels?.[level] ?? { bestScore: 0, completed: false, plays: 0 };
          const levels = {
            ...d.levels,
            [level]: {
              bestScore: Math.max(prev.bestScore, score),
              completed: prev.completed || completed,
              plays: prev.plays + 1,
            },
          };
          const totalScore = Object.values(levels).reduce((sum, l) => sum + l.bestScore, 0);
          // Regulile Firestore acceptă cel mult +1 per scriere; ce rămâne în urmă se recalculează la citire.
          const unlockedLevel = Math.min(unlockedFrom(d.unlockedLevel, (n) => levels[n]?.completed), d.unlockedLevel + 1);
          const credits = creditsOf(d) + score;
          const next = { ...d, levels, totalScore, unlockedLevel, credits, upgrades: upgradesOf(d), updatedAt: fs.serverTimestamp() };
          tx.set(ref, next);
          return next;
        });
        return toProgress(data);
      } catch (err) {
        throw err instanceof BackendError ? err : firebaseError(err);
      }
    },
    async saveEndless(score, wave) {
      const uid = auth.currentUser?.uid;
      if (!uid) throw new BackendError('Nu ești autentificat.');
      score = Math.max(0, Math.min(MAX_ENDLESS_SCORE, Math.floor(score)));
      try {
        const data = await fs.runTransaction(db, async (tx) => {
          const ref = playerRef(uid);
          const snap = await tx.get(ref);
          if (!snap.exists()) throw new BackendError('Profilul jucătorului lipsește.');
          const d = snap.data();
          const prev = d.endless ?? { bestScore: 0, bestWave: 0, plays: 0 };
          const endless = { bestScore: Math.max(prev.bestScore, score), bestWave: Math.max(prev.bestWave, wave), plays: prev.plays + 1 };
          const credits = creditsOf(d) + Math.min(score, MAX_SCORE_PER_LEVEL);
          const next = { ...d, endless, credits, upgrades: upgradesOf(d), updatedAt: fs.serverTimestamp() };
          tx.set(ref, next);
          return next;
        });
        return toProgress(data);
      } catch (err) {
        throw err instanceof BackendError ? err : firebaseError(err);
      }
    },
    async buyUpgrade(id) {
      const uid = auth.currentUser?.uid;
      if (!uid) throw new BackendError('Nu ești autentificat.');
      const upgrade = UPGRADES.find((u) => u.id === id);
      if (!upgrade) throw new BackendError('Upgrade necunoscut.');
      try {
        const data = await fs.runTransaction(db, async (tx) => {
          const ref = playerRef(uid);
          const snap = await tx.get(ref);
          if (!snap.exists()) throw new BackendError('Profilul jucătorului lipsește.');
          const d = snap.data();
          const upgrades = upgradesOf(d);
          const current = upgrades[id];
          if (current >= upgrade.costs.length) throw new BackendError('Upgrade-ul e deja la nivel maxim.');
          const cost = upgrade.costs[current];
          const credits = creditsOf(d);
          if (credits < cost) throw new BackendError('Nu ai destule credite.');
          const next = { ...d, credits: credits - cost, upgrades: { ...upgrades, [id]: current + 1 }, updatedAt: fs.serverTimestamp() };
          tx.set(ref, next);
          return next;
        });
        return toProgress(data);
      } catch (err) {
        throw err instanceof BackendError ? err : firebaseError(err);
      }
    },
    async leaderboard() {
      try {
        const q = fs.query(fs.collection(db, 'players'), fs.orderBy('totalScore', 'desc'), fs.limit(10));
        const snap = await fs.getDocs(q);
        return snap.docs
          .map((s) => s.data())
          .filter((p) => p.totalScore > 0)
          .map((p) => ({
            username: p.username,
            total: p.totalScore,
            completed: Object.values(p.levels ?? {}).filter((l) => l.completed).length,
          }));
      } catch (err) {
        throw firebaseError(err);
      }
    },
  };
}
