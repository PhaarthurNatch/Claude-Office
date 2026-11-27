# Claude's Office

Una webapp para conversar con Claude, que aparece como un personaje chibi animado en 2D viviendo en su departamento.

- **Escena 2D en canvas**, dibujada entera con código (sin imágenes): escritorio con laptop y café humeante, ventana con la ciudad, sofá, planta, estantería, reloj con la hora real y guirnalda de luces.
- **Ciclo día/noche** según tu hora local: sol y nubes de día, luna, estrellas y la lámpara encendida de noche.
- **El personaje está vivo**: cuando nadie le habla, pasea por el depa (teclea en la laptop, mira por la ventana, se sienta en el sofá a escuchar música, revisa sus libros). Parpadea, respira y mueve el pelo.
- **Cuando le escribes**, viene al centro a escucharte, pone cara de pensar mientras espera la respuesta y luego "habla": el texto aparece en un globo de diálogo y la boca se mueve al ritmo de las letras.
- **Expresiones**: Claude elige un ánimo en cada respuesta (`neutral`, `happy`, `thinking`, `surprised`, `sad`) y la cara cambia en consecuencia (ojitos felices y corazones, signo de exclamación, gota de sudor…).
- **Respuestas en streaming** desde la API de Anthropic.

## Cómo correrla

Necesitas Node.js 22 o superior.

```bash
npm install
cp .env.example .env     # y pon tu ANTHROPIC_API_KEY dentro
npm start
```

Abre http://localhost:3000.

Si no configuras una API key, la app arranca en **modo demo** con respuestas simuladas, para que puedas ver la escena y la animación igual.

Tu API key se saca en https://console.anthropic.com. Se queda en el servidor; el navegador nunca la ve.

## Usarla con tu plan de Claude (sin API key)

La API de Anthropic se cobra aparte de tu plan de Claude (Pro/Max), así que la versión con servidor necesita su propia API key. Pero hay otra versión que **usa tu plan**: la misma app publicada como *artifact* de claude.ai.

- Vive en claude.ai, así que no necesitas servidor, hosting ni API key.
- Habla con Claude usando la cuenta de quien la abre; el uso cuenta en su plan. La primera vez pide permiso.
- Modo normal: responde el modelo rápido y, solo en preguntas difíciles, le pide consejo al más capaz (Opus) con una herramienta de la página, `consultar_opus`.
- El botón **Profundo** hace que responda siempre el modelo más capaz.
- Botón **Código**: eliges uno de tus repositorios y le pides tareas a **Claude Code** (sesiones en la nube, con tu plan) a través del conector "Claude Code Remote" de claude.ai. Mientras trabaja, el personaje se sienta a teclear; al terminar te cuenta qué hizo y deja un enlace a la sesión.
- Se genera desde el mismo código de la escena: `npm run build:artifact` crea `artifact/claude-office.html` a partir de `artifact/template.html` y `public/scene.js`.

## Gastar poco: Haiku con Opus de consejero

Alojar la app es gratis, pero cada respuesta de Claude cuesta un poco (se paga por uso en la API de Anthropic). Para que salga casi gratis:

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
3. Te va a pedir dos valores:
   - `ANTHROPIC_API_KEY`: tu API key.
   - `APP_PASSWORD`: una contraseña que tú inventas. **No la dejes vacía**: si alguien encuentra la dirección sin contraseña, podría gastar tu API key.
4. Cuando termine, te da una dirección del tipo `https://claude-office-xxxx.onrender.com`.
5. Ábrela en el celular, escribe la contraseña (se queda guardada) e instálala:
   - **Android (Chrome):** menú ⋮ → **Instalar app** (o "Agregar a la pantalla principal").
   - **iPhone (Safari):** botón Compartir → **Agregar a pantalla de inicio**.

En el plan gratis de Render el servidor se duerme tras un rato sin uso, así que la primera vez que la abras después de una pausa puede tardar alrededor de un minuto en despertar. Cada vez que subas cambios al repo, Render la actualiza sola.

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
