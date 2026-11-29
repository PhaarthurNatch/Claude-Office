# Claude's Office

Una webapp para conversar con Claude, que aparece como un personaje chibi animado en 2D viviendo en su departamento.

- **Escena 2D en canvas**, dibujada entera con código (sin imágenes): escritorio con laptop y café humeante, ventana con la ciudad, sofá, planta, estantería, reloj con la hora real y guirnalda de luces.
- **Ciclo día/noche** según tu hora local: sol y nubes de día, luna, estrellas y la lámpara encendida de noche.
- **El personaje está vivo**: cuando nadie le habla, pasea por el depa (teclea en la laptop, mira por la ventana, se sienta en el sofá a escuchar música, revisa sus libros). Parpadea, respira y mueve el pelo.
- **Cuando le escribes**, viene al centro a escucharte, pone cara de pensar mientras espera la respuesta y luego "habla": el texto aparece en un globo de diálogo y la boca se mueve al ritmo de las letras.
- **Expresiones**: Claude elige un ánimo en cada respuesta (`neutral`, `happy`, `thinking`, `surprised`, `sad`) y la cara cambia en consecuencia (ojitos felices y corazones, signo de exclamación, gota de sudor…).
- **Respuestas en streaming**, con tu plan de Claude (a través de Claude Code) o con la API de Anthropic.
- **Modo código**: le pides tareas y **Claude Code** trabaja en tus proyectos mientras el personaje teclea en su escritorio.

## Su vida en la pieza

El chibi sigue una rutina según tu hora local: de noche duerme en su cama, en la mañana toma té, hace ejercicio y riega la planta, trabaja en su escritorio de día, y en la tarde lee, escucha música o sueña despierto en la alfombra. Al abrir la app lo encuentras en lo que esté haciendo; si le escribes, se levanta a conversar (o va al escritorio si le pides una tarea de código) y después vuelve a lo suyo.

**Contador de uso** (arriba a la izquierda): el uso de tu plan en la ventana de 5 horas y en la semana, como lo informa Claude Code. Tócalo para ver cuándo se renueva. Si se acaba, el chibi deja de trabajar y se dedica a sus cosas hasta que se renueve; si le escribes, te dice a qué hora vuelve, sin gastar nada.

## Cómo correrla

Necesitas Node.js 22 o superior.

```bash
npm install
cp .env.example .env     # y pon tus credenciales dentro (ver abajo)
npm start
```

Abre http://localhost:3000.

La app puede hablar con Claude de dos formas:

- **Con tu plan de Claude (recomendado, sin pagar aparte).** En un computador con Claude Code corre `npx claude setup-token`, inicia sesión con tu cuenta y copia el token que te muestra (dura un año) en `.env` como `CLAUDE_CODE_OAUTH_TOKEN`. El servidor usa el Claude Code oficial para responder, y el uso cuenta en tu plan. Si ya iniciaste sesión con `claude` en ese computador, basta con `OFFICE_BACKEND=claude-code`.
- **Con la API de Anthropic** (se paga por uso): pon `ANTHROPIC_API_KEY`.

Para gastar lo mínimo de tu plan, el chat lo responde **Haiku** con poco razonamiento, respuestas muy cortas y solo los últimos mensajes como contexto; **Opus** se usa solo en el modo código. Se cambia con `OFFICE_MODEL`, `OFFICE_CHAT_EFFORT`, `OFFICE_CODE_MODEL` y `OFFICE_ADVISOR=opus` (consejero opcional en el chat). El chat no puede leer archivos ni correr comandos en el servidor; eso es solo del modo código.

Sin ninguna de las dos, arranca en **modo demo** con respuestas simuladas. Las credenciales se quedan en el servidor; el navegador nunca las ve.

Anthropic permite usar el token de tu plan en scripts y servidores propios con el Claude Code oficial, **para tu uso personal**. No compartas el acceso a tu instancia con otras personas: cada quien debe usar su propia cuenta.

## Modo código: Claude Code desde el chibi

Con `OFFICE_CODE=1`, aparece el botón **Código** en el chat:

1. Elige uno de **tus repos de GitHub** en la lista (aparecen solos si el servidor tiene un `GITHUB_TOKEN`), o pega el enlace de un repo y toca **Agregar**.
2. Escribe la tarea. El Claude Code oficial trabaja en tu repo: ves cada paso que da y su respuesta, y el personaje se sienta a teclear mientras tanto.
3. Los mensajes siguientes continúan la misma sesión. **Nueva** empieza otra; **Detener** corta lo que está haciendo.

Trabaja sobre **tu repo original**: el servidor descarga tus archivos para poder editarlos (como abrirlos en tu computador; no crea una copia en GitHub) y Claude Code sube los cambios a una **rama nueva** de tu repo (`claude/…`) y te dice su nombre. No toca la rama principal salvo que se lo pidas.

Detalles:

- **Permisos:** por defecto usa el modo `auto` de Claude Code, que aprueba solo las acciones seguras (`OFFICE_CODE_PERMISSION` lo cambia).
- **GitHub:** con un `GITHUB_TOKEN` (token *fine-grained* de GitHub) Claude Code puede subir ramas, abrir pull requests y hacer merge cuando se lo pidas. Dale permiso de lectura y escritura en **Contents** y **Pull requests**; para publicar juegos con GitHub Pages, también **Pages** y **Workflows**.
- **Cambiar la propia app desde el chibi:** si le pides cambios en el repo de esta app (por ejemplo "pon una cama en tu pieza"), Claude Code revisa que no se rompió nada (`npm run check`), integra el cambio solo en la rama que publica Render y te avisa. Render publica la versión nueva y la app se recarga sola (espera a que termines de escribir o a que acabe una tarea). En Render, el repo y la rama se detectan solos; en otro lado se pueden indicar con `OFFICE_SELF_REPO` y `OFFICE_SELF_BRANCH`.
- **Probar juegos desde el celular:** pídele que lo publique con **GitHub Pages** y te dé el enlace (`https://usuario.github.io/repo/`).
- **Seguridad:** el modo código ejecuta comandos en el servidor, así que sin `APP_PASSWORD` solo funciona desde el mismo computador. Para usarlo desde el celular, define una contraseña.
- **Segundo plano:** las respuestas del chat y las tareas de código siguen en el servidor aunque dejes la app en segundo plano, se corte la conexión o Android cierre la app. Al volver, la app se reconecta sola y te muestra lo que pasó mientras tanto. En Render, mientras haya algo en curso, el servidor se mantiene despierto solo.

## Usarla con tu plan de Claude (sin API key)

La API de Anthropic se cobra aparte de tu plan de Claude (Pro/Max), así que la versión con servidor necesita su propia API key. Pero hay otra versión que **usa tu plan**: la misma app publicada como *artifact* de claude.ai.

- Vive en claude.ai, así que no necesitas servidor, hosting ni API key.
- Habla con Claude usando la cuenta de quien la abre; el uso cuenta en su plan. La primera vez pide permiso.
- Modo normal: responde el modelo rápido y, solo en preguntas difíciles, le pide consejo al más capaz (Opus) con una herramienta de la página, `consultar_opus`.
- El botón **Profundo** hace que responda siempre el modelo más capaz.
- El botón **Código** intenta usar Claude Code a través del conector "Claude Code Remote", pero hoy claude.ai no se lo permite a las páginas, así que muestra un aviso. Para el modo código, usa la versión con servidor (arriba).
- Se genera desde el mismo código de la escena: `npm run build:artifact` crea `artifact/claude-office.html` a partir de `artifact/template.html` y `public/scene.js`.

## Con la API: Haiku con Opus de consejero

Si usas la API en vez de tu plan, cada respuesta cuesta un poco. Para que salga casi gratis:

```
OFFICE_MODEL=claude-haiku-5-5
OFFICE_ADVISOR=claude-opus-5-5
```

Así responde Haiku 5.5, que es rápido y muy barato, y solo cuando la pregunta es difícil (código, matemáticas, un consejo importante) le consulta a Opus 5.5. Cada consulta a Opus se cobra a precio de Opus, por eso está limitada a una por mensaje. En la [consola de Anthropic](https://console.anthropic.com) puedes poner un límite de gasto mensual.

## Usarla en el celular como app

La app es una **PWA**: se instala en la pantalla de inicio con su ícono y se abre a pantalla completa, sin la barra del navegador. Para instalarla, el celular tiene que abrirla desde una dirección **https**, así que lo más práctico es publicarla gratis en internet.

### Opción recomendada: publicarla en Render (gratis)

1. Crea una cuenta en https://render.com y conecta tu GitHub.
2. Haz clic en **New → Blueprint** y elige este repositorio. Render lee el archivo `render.yaml` y lo configura todo.
3. Te va a pedir estos valores:
   - `CLAUDE_CODE_OAUTH_TOKEN`: el token de tu plan (de `npx claude setup-token`, ver arriba).
   - `APP_PASSWORD`: una contraseña que tú inventas. **No la dejes vacía**: protege tu plan y el modo código.
   - `GITHUB_TOKEN`: opcional, para que Claude Code clone repos privados y suba cambios.
4. Cuando termine, te da una dirección del tipo `https://claude-office-xxxx.onrender.com`.
5. Ábrela en el celular, escribe la contraseña (se queda guardada) e instálala:
   - **Android (Chrome):** menú ⋮ → **Instalar app** (o "Agregar a la pantalla principal").
   - **iPhone (Safari):** botón Compartir → **Agregar a pantalla de inicio**.

En el plan gratis de Render el servidor se duerme tras un rato sin uso, así que la primera vez que la abras después de una pausa puede tardar alrededor de un minuto en despertar. Al dormirse también se borran los proyectos clonados (hay que clonarlos de nuevo), y su poca memoria puede quedarse corta para tareas grandes de Claude Code. Para el modo código, lo más cómodo es correr el servidor en tu propio computador o en un plan pagado. Cada vez que subas cambios al repo, Render la actualiza sola.

### Opción rápida para probar: tu compu y el celular en el mismo Wi-Fi

1. Corre `npm start` en tu computador. En la consola aparece una línea como `Desde tu celular (misma red Wi-Fi): http://192.168.1.23:3000`.
2. Abre esa dirección en el navegador del celular.

Así funciona el chat, pero como no es https, el celular no la instala como app de verdad. Además solo anda mientras tu computador esté prendido y en la misma red.

### En el celular

- La conversación se guarda en el teléfono; el botón ↺ empieza una nueva.
- Funciona en vertical (escena arriba, chat abajo) y en horizontal (lado a lado).
- En el celular, Enter hace salto de línea y se envía con el botón ➤.

### Opciones (`.env`)

| Variable | Por defecto | Para qué sirve |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | Tu clave de la API de Anthropic |
| `OFFICE_MODEL` | `claude-opus-5-5` | Modelo que responde. `claude-haiku-5-5` es mucho más barato |
| `OFFICE_ADVISOR` | — | Consejero opcional: un modelo más inteligente que el principal consulta solo en preguntas difíciles (ej. `claude-opus-5-5`) |
| `OFFICE_EFFORT` | `low` | Esfuerzo de razonamiento (`low`, `medium`, `high`). `low` responde más rápido, que es lo mejor para charlar |
| `PORT` | `3000` | Puerto del servidor |
| `APP_PASSWORD` | — | Contraseña para entrar. Si la defines, la app la pide antes de dejarte hablar |
| `MOCK` | — | Ponlo en `1` para forzar el modo demo |

### Trucos

- Haz clic (o toca) sobre el personaje para que se alegre.
- Abre `http://localhost:3000/?hora=22` (o cualquier hora de 0 a 23) para ver la escena a esa hora sin esperar.

## Cómo está hecha

```
server.js          Servidor Express: sirve la página y hace de puente con la API de Claude (streaming por SSE)
public/index.html  La página
public/style.css   Estilos (versión escritorio y móvil)
public/app.js      El chat: envía mensajes, lee el streaming y le avisa a la escena qué hacer
public/scene.js    La escena: dibujo del depa, el personaje, sus animaciones y estados
claude-code.js     Corre el Claude Code oficial (`claude -p`) y traduce lo que hace a eventos para la app
public/sw.js       Service worker (permite instalarla y abrirla con mala conexión)
public/manifest.webmanifest, public/icons/   Nombre, colores e íconos de la app instalada
render.yaml        Configuración para publicarla en Render
artifact/          Versión para claude.ai (usa tu plan de Claude en vez de una API key)
scripts/build-artifact.mjs   Arma esa versión en un solo archivo
```

El historial de la conversación vive en el navegador (guardado en el teléfono o computador) y se manda completo en cada mensaje. El servidor le pide a Claude que empiece cada respuesta con una etiqueta como `[mood:happy]`; el navegador la usa para la expresión y la oculta del texto.

Se activan los *fallbacks* del lado del servidor (`fallbacks: "default"`): si un filtro de seguridad rechaza un mensaje por error, la API lo reintenta automáticamente con un modelo de respaldo.

## Ideas para seguir

- Voz: que Claude hable en voz alta (por ejemplo con ElevenLabs o la síntesis de voz del navegador) sincronizando la boca.
- Que Claude pueda moverse por el depa a pedido (`[action:sofa]`, `[action:cafe]`…).
- Más cuartos, mascotas, ropa según el clima.

## Versión web para cualquiera (sin Claude)

En `web/` está la versión pública: solo el duende en su casa, sin chat ni servidor.
Cada persona que abre el enlace tiene su propio duende (se guarda en su navegador) y le pone nombre.

- Se publica sola en Firebase Hosting con `.github/workflows/firebase.yml` en cada cambio.
- Una sola vez: crea un proyecto en Firebase (con Hosting), genera una clave de cuenta de servicio
  y guárdala en GitHub como secreto `FIREBASE_SERVICE_ACCOUNT`; el ID del proyecto va como variable `FIREBASE_PROJECT_ID`.
- El enlace queda en `https://<id-del-proyecto>.web.app`.
- Entrar con Google (opcional): el duende se guarda en Firestore (`duendes/{uid}`) y es el mismo en todos tus dispositivos.
  En la consola: registra una app web, activa Authentication → Google y crea la base de Firestore.
  Las reglas (`firestore.rules`) se publican con el mismo workflow.
- Para probarla en tu computador: `node scripts/build-web.mjs` y sirve la carpeta `_site/`.
