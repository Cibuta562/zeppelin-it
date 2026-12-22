// /api/config pe Vercel: acolo jocul folosește mereu Firebase, pentru că SQLite n-ar avea disc persistent.
// Local, aceeași rută o servește server/index.js.
export function GET() {
  const firebase = {
    apiKey: process.env.FIREBASE_API_KEY,
    authDomain: process.env.FIREBASE_AUTH_DOMAIN,
    projectId: process.env.FIREBASE_PROJECT_ID,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.FIREBASE_APP_ID,
  };
  if (!firebase.apiKey || !firebase.authDomain || !firebase.projectId || !firebase.appId) {
    return Response.json({ error: 'Lipsesc variabilele FIREBASE_* în proiectul Vercel.' }, { status: 500 });
  }
  return Response.json({ backend: 'firebase', firebase }, { headers: { 'Cache-Control': 'no-store' } });
}
