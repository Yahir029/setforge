# Conectar SetForge con Firebase

Esta guía explica cómo crear el proyecto de Firebase que usa la sincronización de
SetForge (playlists y cue points) y cómo configurarlo en la app.

> **¿Necesito crear un proyecto de Firebase?** Sí. La sincronización usa
> Firestore (base de datos en la nube) y Firebase Authentication (correo y
> contraseña). El plan gratuito **Spark** es suficiente para desarrollo y
> pruebas personales; solo necesitarás el plan Blaze si superas las cuotas
> gratuitas o quieres funciones de pago.

---

## 1. Crear el proyecto

1. Entra en <https://console.firebase.google.com> con tu cuenta de Google.
2. Pulsa **Crear proyecto** (o *Add project*).
3. Ponle un nombre, por ejemplo `setforge`.
4. Google Analytics es opcional; puedes desactivarlo.
5. Espera a que se cree y pulsa **Continuar**.

## 2. Crear la base de datos Firestore

1. En el menú izquierdo: **Compilación → Firestore Database**.
2. Pulsa **Crear base de datos**.
3. Elige **Modo de producción** (las reglas se configuran en el paso 4).
4. Selecciona una ubicación cercana (por ejemplo `europe-west1` o
   `us-central1`). **No se puede cambiar después.**
5. Pulsa **Habilitar**.

> Usa **Firestore**, no Realtime Database. SetForge no usa Realtime Database.

## 3. Activar el inicio de sesión por correo

1. Menú: **Compilación → Authentication**.
2. Pulsa **Comenzar**.
3. En la pestaña **Sign-in method**, habilita **Correo electrónico/Contraseña**.
4. Ve a la pestaña **Users** y pulsa **Añadir usuario**.
5. Crea el usuario con el que iniciarás sesión en SetForge (correo y
   contraseña). La app todavía no tiene pantalla de registro, así que el
   usuario se crea aquí.

### 3b. Inicio de sesión con Google (opcional)

Si además habilitaste el proveedor **Google** en Firebase:

1. Firebase te pedirá configurar la pantalla de consentimiento OAuth. En
   **Google Cloud Console → APIs & Services → OAuth consent screen**, elige
   tipo **External**, pon un nombre y tu correo de soporte.
2. Mientras la app esté en modo **Testing**, solo los usuarios añadidos en
   **Test users** pueden entrar. Añade tu correo ahí (o publica la app).
3. No necesitas pegar un Client ID ni un secret en SetForge: el popup usa el
   `authDomain` de tu proyecto.
4. En la app, página **Sync**, pulsa **Continuar con Google**.
5. El popup de Google se abre en una ventana de Electron y el token se envía
   al proceso principal, que es donde viven Firebase Auth y Firestore.

> SetForge sirve la interfaz desde `http://localhost` tanto en desarrollo como
> en la versión compilada (un pequeño servidor local en el proceso principal).
> `localhost` es un dominio autorizado por defecto en Firebase, así que el
> popup de Google funciona en ambos casos. Si ves `auth/unauthorized-domain`,
> añade el dominio en **Authentication → Settings → Authorized domains**.


## 4. Reglas de seguridad de Firestore

Cada usuario solo puede leer y escribir su propia carpeta de sincronización
(`users/{uid}/sync`). En **Firestore Database → Reglas**, pega esto y publica:

```js
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{userId}/sync/{docId} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
  }
}
```

Sin estas reglas verás errores `permission-denied` al sincronizar.

## 5. Obtener la configuración web

1. Ve a **Configuración del proyecto** (engranaje) → **General**.
2. Baja hasta **Tus apps** y pulsa el icono **Web** (`</>`).
3. Registra la app con un nombre, por ejemplo `SetForge Desktop`.
4. Firebase te muestra un objeto `firebaseConfig`:

```js
const firebaseConfig = {
  apiKey: 'AIza...',
  authDomain: 'setforge-xxxx.firebaseapp.com',
  projectId: 'setforge-xxxx',
  storageBucket: 'setforge-xxxx.firebasestorage.app',
  messagingSenderId: '1234567890',
  appId: '1:1234567890:web:abcdef'
}
```

SetForge solo necesita `apiKey`, `authDomain`, `projectId` y `appId`.

## 6. Configurar la app

Copia el archivo de ejemplo y rellena los valores:

```bash
cd apps/desktop
cp .env.example .env
```

Edita `apps/desktop/.env`:

```dotenv
MAIN_VITE_FIREBASE_API_KEY=AIza...
MAIN_VITE_FIREBASE_AUTH_DOMAIN=setforge-xxxx.firebaseapp.com
MAIN_VITE_FIREBASE_PROJECT_ID=setforge-xxxx
MAIN_VITE_FIREBASE_APP_ID=1:1234567890:web:abcdef
```

Notas:

- `apps/desktop/.env` está en `.gitignore`; **no lo subas al repositorio**.
- La configuración web de Firebase **no es secreta** (está pensada para
  clientes); la seguridad real la dan las reglas de Firestore.
- electron-vite lee el `.env` al arrancar/compilar. Si editas el archivo con la
  app en marcha, reinicia `npm run dev`.
- En CI o al empaquetar también puedes usar variables de entorno reales:
  `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`,
  `FIREBASE_APP_ID` (tienen prioridad menor que las `MAIN_VITE_*`).

## 7. Probar la sincronización

1. Arranca la app:

   ```bash
   npm run dev --workspace @setforge/desktop
   ```

   o, desde `apps/desktop`, `npm run dev`.

2. Abre la página **Sync** en la barra lateral.
3. Introduce el correo y la contraseña del usuario que creaste en el paso 3 y
   pulsa **Iniciar sesión**.
4. Crea una playlist en **Biblioteca** (así se encola un cambio).
5. Pulsa **Sincronizar ahora**. Deberías ver algo como
   `Sincronización completada: 0 cambios leídos · 1 enviados`.
6. Comprueba en Firebase Console → **Firestore Database** que aparece:
   `users/{tu-uid}/sync/playlist:{id}` con los datos de la playlist.
7. Para probar la bajada de cambios, inicia sesión con el mismo usuario en otro
   equipo (o borra la playlist local, crea otra y sincroniza) y pulsa
   **Sincronizar ahora**: las playlists y cues remotos se aplican en SQLite.

> Tras iniciar sesión la app muestra el **display name** reportado por Firebase
> (o Google); si no existe, muestra el UID como identificador.

### Sincronización automática

El botón **Activar auto-sync (60 s)** lanza el worker que sincroniza cada
minuto. Si el build tiene credenciales (`FIREBASE_API_KEY` presente), el worker
se inicia solo al arrancar la app.

## 8. Qué se sincroniza (y qué no)

| Dato | ¿Se sincroniza? | Motivo |
|---|---|---|
| Playlists (nombre, orden, pistas) | Sí | Son datos portables |
| Cue points | Sí | Son datos portables |
| Tracks / archivos de audio | **No** | Las rutas de archivo son locales de cada equipo |
| Ajustes de la app | Aún no | Pendiente: hoy viven en `localStorage` |

## 9. Problemas frecuentes

| Error | Causa / solución |
|---|---|
| `auth/invalid-api-key` | El `apiKey` del `.env` es incorrecto o el `.env` no se cargó. Reinicia la app. |
| `auth/operation-not-allowed` | Falta habilitar **Correo electrónico/Contraseña** en Authentication. |
| `auth/user-not-found` / `auth/wrong-password` | El usuario no existe o la contraseña no coincide; créalo en Authentication → Users. |
| `permission-denied` | Las reglas de Firestore no están publicadas o el usuario no está autenticado. |
| `auth/unauthorized-domain` con Google | El origen no está autorizado. Añade el dominio en **Authentication → Settings → Authorized domains** (`localhost` ya viene autorizado). |
| `auth/popup-blocked` | La ventana no pudo abrirse. Cierra popups bloqueados y vuelve a pulsar **Continuar con Google**. |
| `auth/popup-closed-by-user` | Cerraste la ventana de Google; vuelve a intentarlo. No es un error real. |
| `auth/operation-not-allowed` con Google | Falta configurar la pantalla de consentimiento OAuth o el proveedor no está habilitado. |
| El estado sigue en `offline` | No hay credenciales (`config.apiKey` vacío): revisa `apps/desktop/.env`. |
| El estado sigue en `local` | Hay credenciales pero no has iniciado sesión. |
| Sincroniza pero no aparecen documentos | El outbox estaba vacío: crea o edita una playlist/cue antes de sincronizar. |
| `Firebase no inicializado` | La app arrancó antes de cargar la configuración; reinicia. |
| El selector de cuentas de Google muestra "Selecciona una cuenta" / "Ir a project-" | Es la pantalla normal del account chooser / consentimiento. El usuario solo tiene que elegir la cuenta y dar acceso. Si Google pide autorización, completa el consentimiento; si está en Testing, añade el email de prueba en *OAuth consent screen → Test users*. |

## 10. Límites del plan gratuito

El plan Spark incluye Firestore con cuotas diarias (lecturas, escrituras,
eliminaciones y almacenamiento). Para una biblioteca personal de DJ suele ser
más que suficiente. Consulta los límites actuales en
<https://firebase.google.com/pricing>.

> La sesión de Firebase en el proceso principal es en memoria: al cerrar y
> volver a abrir SetForge tendrás que iniciar sesión de nuevo. La persistencia
> de sesión está pendiente.
