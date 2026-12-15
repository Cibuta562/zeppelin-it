// Stratul de date: aceeași interfață pentru serverul local (SQLite) și pentru Firebase.
// Ambele întorc progresul în forma { unlockedLevel, totalScore, levels: [{ level, unlocked, bestScore, completed, plays }] }.

export const LEVEL_COUNT = 3;
const MAX_SCORE_PER_LEVEL = 100_000;
const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/13.5.1';
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,20}$/;

export class BackendError extends Error {}

function validate(username, password) {
  if (!USERNAME_RE.test(username)) {
    throw new BackendError('Numele de utilizator trebuie să aibă 3–20 caractere: litere, cifre, „_”, „.” sau „-”.');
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
    async leaderboard() {
      return (await call('GET', '/api/leaderboard')).leaderboard;
    },
  };
}

// ── Firebase (Auth + Firestore) ──────────────────────────────────────────────

function emptyPlayer(username) {
  return { username, unlockedLevel: 1, totalScore: 0, levels: {} };
}

function toProgress(data) {
  const levels = [];
  for (let level = 1; level <= LEVEL_COUNT; level++) {
    const l = data.levels?.[level] ?? {};
    levels.push({
      level,
      unlocked: level <= data.unlockedLevel,
      bestScore: l.bestScore ?? 0,
      completed: Boolean(l.completed),
      plays: l.plays ?? 0,
    });
  }
  return { unlockedLevel: data.unlockedLevel, totalScore: data.totalScore, levels };
}

const FIREBASE_ERRORS = {
  'auth/email-already-in-use': 'Numele de utilizator e deja folosit.',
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

  // Firebase cere email; numele de utilizator devine un email intern, nefolosit pentru trimitere.
  const toEmail = (username) => `${username.toLowerCase()}@${firebaseConfig.projectId}.firebaseapp.com`;
  const playerRef = (uid) => fs.doc(db, 'players', uid);

  async function loadPlayer(user) {
    const ref = playerRef(user.uid);
    const snap = await fs.getDoc(ref);
    if (snap.exists()) return snap.data();
    // Contul există în Auth, dar documentul lipsește (ex. crearea a fost întreruptă): îl refacem.
    const username = user.displayName || user.email.split('@')[0];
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
        await fa.updateProfile(user, { displayName: username });
        const player = emptyPlayer(username);
        await fs.setDoc(playerRef(user.uid), { ...player, createdAt: fs.serverTimestamp(), updatedAt: fs.serverTimestamp() });
        return session(player);
      } catch (err) {
        throw firebaseError(err);
      }
    },
    async login(username, password) {
      if (!USERNAME_RE.test(username)) throw new BackendError('Utilizator sau parolă greșită.');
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
          if (level > d.unlockedLevel) throw new BackendError('Nivelul nu e deblocat încă.');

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
          const unlockedLevel = completed ? Math.max(d.unlockedLevel, Math.min(level + 1, LEVEL_COUNT)) : d.unlockedLevel;
          const next = { ...d, levels, totalScore, unlockedLevel, updatedAt: fs.serverTimestamp() };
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
