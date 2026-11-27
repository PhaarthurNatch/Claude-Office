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

### Opciones (`.env`)

| Variable | Por defecto | Para qué sirve |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | Tu clave de la API de Anthropic |
| `CLAUDE_MODEL` | `claude-opus-5-5` | Modelo a usar |
| `CLAUDE_EFFORT` | `low` | Esfuerzo de razonamiento (`low`, `medium`, `high`). `low` responde más rápido, que es lo mejor para charlar |
| `PORT` | `3000` | Puerto del servidor |
| `MOCK` | — | Ponlo en `1` para forzar el modo demo |

### Trucos

- Haz clic sobre el personaje para que se alegre.
- Abre `http://localhost:3000/?hora=22` (o cualquier hora de 0 a 23) para ver la escena a esa hora sin esperar.

## Cómo está hecha

```
server.js          Servidor Express: sirve la página y hace de puente con la API de Claude (streaming por SSE)
public/index.html  La página
public/style.css   Estilos (versión escritorio y móvil)
public/app.js      El chat: envía mensajes, lee el streaming y le avisa a la escena qué hacer
public/scene.js    La escena: dibujo del depa, el personaje, sus animaciones y estados
```

El historial de la conversación vive en el navegador y se manda completo en cada mensaje (se reinicia al recargar). El servidor le pide a Claude que empiece cada respuesta con una etiqueta como `[mood:happy]`; el navegador la usa para la expresión y la oculta del texto.

Se activan los *fallbacks* del lado del servidor (`fallbacks: "default"`): si un filtro de seguridad rechaza un mensaje por error, la API lo reintenta automáticamente con un modelo de respaldo.

## Ideas para seguir

- Voz: que Claude hable en voz alta (por ejemplo con ElevenLabs o la síntesis de voz del navegador) sincronizando la boca.
- Que Claude pueda moverse por el depa a pedido (`[action:sofa]`, `[action:cafe]`…).
- Guardar la conversación entre recargas.
- Más cuartos, mascotas, ropa según el clima.
