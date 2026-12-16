// Conexión con Firebase: base de datos en vivo (Firestore) e ingreso de la administración (Authentication).
// app.js solo usa la interfaz que devuelve connect(): db.doc(), db.collection(), db.batchSet() y auth.*
const V = '10.12.2';
const CDN = `https://www.gstatic.com/firebasejs/${V}/`;

export async function connect(cfg) {
  const [{ initializeApp }, fs, au] = await Promise.all([
    import(CDN + 'firebase-app.js'),
    import(CDN + 'firebase-firestore.js'),
    import(CDN + 'firebase-auth.js')
  ]);
  const app = initializeApp(cfg);

  // Guarda una copia en el teléfono: la natillera se puede consultar sin internet.
  let store;
  try {
    store = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
  } catch {
    store = fs.getFirestore(app);
  }
  const auth = au.getAuth(app);

  const db = {
    doc(path) {
      const ref = fs.doc(store, path);
      return {
        set: v => fs.setDoc(ref, v),
        delete: () => fs.deleteDoc(ref),
        onSnapshot: (ok, err) => fs.onSnapshot(ref, { includeMetadataChanges: true },
          s => ok({ exists: s.exists(), data: () => s.data(), metadata: s.metadata }), err)
      };
    },
    collection(path) {
      const ref = fs.collection(store, path);
      return {
        onSnapshot: (ok, err) => fs.onSnapshot(ref, { includeMetadataChanges: true },
          s => ok({ docs: s.docs.map(d => ({ id: d.id, data: () => d.data() })), metadata: s.metadata }), err)
      };
    },
    // Escribe muchos registros de una vez (cargar una copia de seguridad).
    async batchSet(items) {
      for (let i = 0; i < items.length; i += 400) {
        const b = fs.writeBatch(store);
        items.slice(i, i + 400).forEach(([path, value]) => b.set(fs.doc(store, path), value));
        await b.commit();
      }
    }
  };

  const authApi = {
    onChange(cb) {
      return au.onAuthStateChanged(auth, async u => {
        if (!u) return cb(null);
        let admin = false;
        try { admin = (await fs.getDoc(fs.doc(store, 'admins/' + u.uid))).exists(); } catch { admin = false; }
        cb({ uid: u.uid, email: u.email, admin });
      });
    },
    signIn: (email, pass) => au.signInWithEmailAndPassword(auth, email, pass),
    signOut: () => au.signOut(auth),
    reset: email => au.sendPasswordResetEmail(auth, email)
  };

  return { db, auth: authApi };
}
