// Cuenta de Google con Firebase: tu duende se guarda en la nube y es el mismo en todos tus dispositivos.
// La app vive en GitHub Pages; Firebase solo se usa para entrar con Google y guardar el duende (Firestore).
// La configuración viene en firebase-config.json (la arma el build). Sin ella, todo funciona solo en este navegador.
const V = "10.12.2";
const sdk = (name) => import(`https://www.gstatic.com/firebasejs/${V}/firebase-${name}.js`);

export async function initCloud({ onUser }) {
  let cfg;
  try {
    const res = await fetch("firebase-config.json", { cache: "no-store" });
    if (!res.ok) return null;
    cfg = await res.json();
  } catch {
    return null;
  }
  if (!cfg?.apiKey || !cfg?.projectId) return null;
  const [{ initializeApp }, A, F] = await Promise.all([sdk("app"), sdk("auth"), sdk("firestore")]);
  const app = initializeApp(cfg);
  const auth = A.getAuth(app);
  const db = F.getFirestore(app);
  let user = null;
  A.onAuthStateChanged(auth, (u) => {
    user = u;
    onUser(u ? { uid: u.uid, name: u.displayName || "", photo: u.photoURL || "" } : null);
  });
  const ref = () => F.doc(db, "duendes", user.uid);
  return {
    async signIn() {
      const provider = new A.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      // una ventanita de Google; si el navegador la bloquea, se va a Google y vuelve
      try {
        await A.signInWithPopup(auth, provider);
      } catch (e) {
        if (/popup-blocked|operation-not-supported/.test(e.code || "")) return A.signInWithRedirect(auth, provider);
        if (e.code === "auth/popup-closed-by-user" || e.code === "auth/cancelled-popup-request") return;
        throw e;
      }
    },
    signOut: () => A.signOut(auth),
    async load() {
      if (!user) return null;
      const snap = await F.getDoc(ref());
      return snap.exists() ? snap.data() : null;
    },
    async save(data) {
      if (!user) return;
      await F.setDoc(ref(), { ...data, updatedAt: F.serverTimestamp() });
    },
  };
}
