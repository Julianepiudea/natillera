// Datos de conexión del proyecto de Firebase de la natillera.
// Se copian de: consola de Firebase > Configuración del proyecto > Tus apps > app web > firebaseConfig.
// No son secretos: Firebase los diseña para ir en la página. Lo que protege los datos son las reglas
// (firestore.rules), que solo dejan escribir a las cuentas registradas en la colección "admins".
window.NATILLERA_FIREBASE = {
  apiKey: '',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: ''
};
