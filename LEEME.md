# Natillera

Una app web para llevar el ahorro de la natillera. Cada socio ve su tarjeta de sellos, sus préstamos, los préstamos que respalda como codeudor y las condiciones. La administración registra aportes, préstamos, pagos y actividades, y cuadra la caja. Los cambios aparecen al instante en todos los teléfonos.

- **Página:** GitHub Pages sirve los archivos de este repositorio.
- **Datos:** viven en Firebase (Firestore), no en este repositorio. Aquí no hay nombres ni montos de los socios.
- **Demostración:** abre la página con `?demo` al final para verla con datos inventados.

## Conectar la base de datos (una sola vez)

1. Entra a <https://console.firebase.google.com> con la cuenta de Google de la administración y crea un proyecto, por ejemplo `natillera`. Google Analytics no hace falta.
2. **Firestore:** en el menú, *Compilación → Firestore Database → Crear base de datos*. Elige la ubicación `southamerica-east1` o `us-central1` y el modo de producción.
3. **Reglas:** en Firestore, pestaña *Reglas*, borra lo que haya, pega el contenido de [`firestore.rules`](firestore.rules) y toca *Publicar*.
4. **Ingreso:** en *Compilación → Authentication → Comenzar*, activa *Correo electrónico/contraseña*.
5. **Tu usuario:** en *Authentication → Usuarios → Agregar usuario*, escribe tu correo y una contraseña. Copia el **UID** que aparece en la lista.
6. **Permiso de administración:** en *Firestore → Iniciar colección*, crea la colección `admins`. Como ID del documento pega tu UID y agrega un campo `nombre` con tu nombre.
7. **App web:** en *Configuración del proyecto* (el engranaje) → *Tus apps*, toca `</>`, registra la app y copia el bloque `firebaseConfig`.
8. Pega esos valores en [`firebase-config.js`](firebase-config.js) y sube el cambio. También se puede editar directo en GitHub, con el lápiz.
9. **Dominio autorizado:** en *Authentication → Configuración → Dominios autorizados*, agrega `julianepiudea.github.io`.

Después abre la página, toca **Soy de la administración** y entra con tu correo. Para cargar los datos del Excel, ve a *Ajustes → Cargar una copia* y elige `datos-iniciales.json`. Ese archivo está en la carpeta del proyecto en el computador, no en este repositorio.

## Más administradores

Crea su usuario en *Authentication*. Luego crea un documento en `admins` cuyo ID sea su UID. Si alguien entra sin ese permiso, la página le muestra su UID para que se lo envíe a la administración.

## Seguridad

- Los socios no necesitan cuenta: cualquiera que tenga el enlace puede **ver** la natillera, pero no cambiarla.
- Solo escriben las cuentas que están en `admins`. Firebase lo hace cumplir en el servidor, con las reglas de `firestore.rules`.
- Los valores de `firebase-config.js` no son secretos: Firebase los diseña para ir en la página.
- Descarga una copia de seguridad cada mes desde *Ajustes*.

## Archivos

| Archivo | Para qué sirve |
| --- | --- |
| `index.html`, `styles.css`, `app.js` | La app |
| `firebase.js` | La conexión con Firestore y Authentication |
| `firebase-config.js` | Los datos del proyecto de Firebase |
| `firestore.rules` | Quién puede leer y escribir |
| `sw.js`, `manifest.webmanifest`, `icons/` | Instalación en el teléfono y uso sin internet |
| `demo.js` | Los datos inventados de la demostración |
