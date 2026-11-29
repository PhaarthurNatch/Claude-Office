// Cuenta de Google con Firebase: tu duende se guarda en la nube y es el mismo en todos tus dispositivos.
// La configuración la entrega Firebase Hosting en /__/firebase/init.json (no hay llaves en el código).
// Sin Firebase (por ejemplo, probando en tu computador) todo sigue funcionando solo en este navegador.
const V = "10.12.2";
const sdk = (name) => import(`https://www.gstatic.com/firebasejs/${V}/firebase-${name}.js`);

export async function initCloud({ onUser }) {
  let cfg;
  try {
    const res = await fetch("/__/firebase/init.json", { cache: "no-store" });
    if (!res.ok) return null;
    cfg = await res.json();
  } catch {
    return null;
  }
  // el inicio de sesión funciona mejor en el mismo dominio de la app
  if (/\.(web\.app|firebaseapp\.com)$/.test(location.hostname)) cfg.authDomain = location.hostname;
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
      // instalada como app (o si el navegador bloquea la ventanita), se va a Google y vuelve
      const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
      if (standalone) return A.signInWithRedirect(auth, provider);
      try {
        await A.signInWithPopup(auth, provider);
      } catch (e) {
        if (/popup-blocked|operation-not-supported|popup-closed-by-user/.test(e.code || "") && e.code !== "auth/popup-closed-by-user") return A.signInWithRedirect(auth, provider);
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
