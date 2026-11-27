#!/usr/bin/env bash
# Saca el token de tu plan de Claude (claude setup-token) sin tener que pegar nada en la
# terminal: útil desde el celular. El código se pega en codigo.txt y el token queda en token.txt.
# Uso (en un Codespace o cualquier Linux/Mac con Node): bash scripts/sacar-token.sh
set -u
DIR="$(cd "$(dirname "$0")/.." && pwd)"
CODE_FILE="$DIR/codigo.txt"
TOKEN_FILE="$DIR/token.txt"
LOG="$(mktemp)"
FIFO="$(mktemp -u)"
mkfifo "$FIFO"
rm -f "$CODE_FILE" "$TOKEN_FILE"
cleanup() { kill "$PID" 2>/dev/null; rm -f "$FIFO" "$LOG"; }
trap cleanup EXIT

# Corre setup-token en una terminal virtual ancha (para que el enlace y el token no se corten).
exec 3<>"$FIFO"
script -qfc "stty cols 1000 rows 50; npx -y @anthropic-ai/claude-code@2.1.332 setup-token" /dev/null <&3 >"$LOG" 2>&1 &
PID=$!

echo "Preparando… (puede tardar un minuto la primera vez)"
URL=""
for _ in $(seq 1 180); do
  URL="$(grep -ao 'https://claude\.ai/oauth/authorize?[A-Za-z0-9_-]*' "$LOG" | head -1)"
  [ -n "$URL" ] && break
  sleep 1
done
if [ -z "$URL" ]; then
  echo "No apareció el enlace. Vuelve a correr el script."
  exit 1
fi

: >"$CODE_FILE"
command -v code >/dev/null && code "$CODE_FILE" >/dev/null 2>&1
echo
echo "1) Abre este enlace en Chrome (no en la app de Claude), inicia sesión y autoriza:"
echo
echo "   $URL"
echo
echo "2) Copia el código que te muestra (con su botón de copiar) y pégalo en el archivo"
echo "   codigo.txt, que se abrió arriba. Se guarda solo en un segundo."
echo
echo "Esperando el código…"
while [ ! -s "$CODE_FILE" ]; do
  if ! kill -0 "$PID" 2>/dev/null; then
    echo "El proceso se cerró. Vuelve a correr el script."
    exit 1
  fi
  sleep 1
done
sleep 1
CODE="$(tr -d ' \r\n\t' <"$CODE_FILE")"
printf '%s\r' "$CODE" >&3
echo "Código enviado. Esperando el token…"

for _ in $(seq 1 90); do
  TOKEN="$(grep -ao 'sk-ant-oat[0-9A-Za-z_-]*' "$LOG" | head -1)"
  if [ -n "$TOKEN" ]; then
    printf '%s\n' "$TOKEN" >"$TOKEN_FILE"
    rm -f "$CODE_FILE"
    command -v code >/dev/null && code "$TOKEN_FILE" >/dev/null 2>&1
    echo
    echo "¡Listo! El token quedó en token.txt (se abrió arriba)."
    echo "Cópialo a Render como CLAUDE_CODE_OAUTH_TOKEN y después borra token.txt."
    exit 0
  fi
  if grep -aqiE 'invalid|expired|error' "$LOG"; then
    echo
    echo "Claude respondió con un error:"
    sed 's/\x1b\[[0-9;?]*[A-Za-z]//g; s/\x1b\][^\x07]*\x07//g' "$LOG" | tr -s ' \r' | grep -aiE 'invalid|expired|error' | tail -3
    echo "Vuelve a correr el script y usa el enlace NUEVO que te muestre."
    exit 1
  fi
  sleep 1
done
echo "No llegó el token. Vuelve a correr el script."
exit 1
