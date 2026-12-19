#!/bin/bash
# Instala en esta Mac el ayudante "Conducto Archivos": cuando en el CRM eliges un archivo de la
# unidad compartida, se abre desde Google Drive para escritorio (Finder) en vez de Drive en Chrome.
#
#   curl -fsSL https://www.conductocrm.cloud/ayudante/instalar-mac.sh | bash
#
# Requiere Google Drive para escritorio con la unidad "Conducto Archivos" visible en Finder.
set -euo pipefail

if [ "$(uname)" != "Darwin" ]; then
  echo "Este instalador es sólo para Mac."
  exit 1
fi

APP="${CONDUCTO_DESTINO:-$HOME/Applications/Conducto Archivos.app}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cat > "$TMP/ayudante.applescript" <<'APPLESCRIPT'
on open location enlace
	set script_js to POSIX path of (path to resource "abrir.js")
	set aviso to do shell script "/usr/bin/osascript -l JavaScript " & quoted form of script_js & " " & quoted form of enlace
	if aviso is not "" then
		activate
		display alert "Conducto Archivos" message aviso
	end if
end open location

on run
	activate
	display alert "Conducto Archivos" message "El ayudante está instalado. Elige un archivo en la pantalla Archivos del CRM y se abrirá desde Finder."
end run
APPLESCRIPT

cat > "$TMP/abrir.js" <<'JAVASCRIPT'
ObjC.import('AppKit')

// Nunca se ejecutan: se muestran en Finder aunque se pida abrirlas.
const PELIGROSAS = ['app', 'command', 'sh', 'bash', 'zsh', 'csh', 'tool', 'pkg', 'mpkg', 'dmg', 'workflow', 'action',
  'scpt', 'scptd', 'applescript', 'terminal', 'term', 'jar', 'py', 'rb', 'pl', 'php', 'js', 'webloc', 'inetloc',
  'fileloc', 'url', 'prefpane', 'kext', 'bundle', 'plugin', 'osax', 'saver', 'mobileconfig', 'shortcut']

const fm = $.NSFileManager.defaultManager
const existe = ruta => fm.fileExistsAtPath(ruta)
const real = ruta => ObjC.unwrap($(ruta).stringByResolvingSymlinksInPath)

// Dónde monta Google Drive para escritorio la unidad compartida (en español o en inglés).
function raices() {
  const forzada = $.NSProcessInfo.processInfo.environment.objectForKey('CONDUCTO_RAIZ')
  if (!forzada.isNil()) return [ObjC.unwrap(forzada)].filter(existe)
  const nube = ObjC.unwrap($.NSHomeDirectory()) + '/Library/CloudStorage'
  const cuentas = (ObjC.deepUnwrap(fm.contentsOfDirectoryAtPathError(nube, null)) || [])
    .filter(nombre => nombre.startsWith('GoogleDrive-'))
    .map(nombre => nube + '/' + nombre)
  const bases = [...cuentas, '/Volumes/GoogleDrive']
  const candidatas = []
  for (const base of bases) for (const unidades of ['Unidades compartidas', 'Shared drives']) candidatas.push(base + '/' + unidades + '/Conducto Archivos')
  return candidatas.filter(existe)
}

// Baja carpeta por carpeta; si algo aún no está en esta Mac, se queda en lo más cercano que sí está.
function ubicar(raiz, segmentos) {
  let ruta = raiz
  let encontrados = 0
  for (const segmento of segmentos) {
    // En Finder una "/" del nombre en Drive es ":" en la ruta del sistema.
    const siguiente = ruta + '/' + segmento.replace(/\//g, ':')
    if (!existe(siguiente)) break
    ruta = siguiente
    encontrados++
  }
  return { ruta, encontrados }
}

function run(argv) {
  const accion = /^conducto-archivos:\/\/(abrir|mostrar)\/?\?r=([^&#]*)$/.exec(String(argv[0] || ''))
  if (!accion) return 'El enlace no es de Conducto Archivos.'
  let segmentos
  try { segmentos = JSON.parse(decodeURIComponent(accion[2])) } catch (error) { return 'El enlace no es de Conducto Archivos.' }
  const validos = Array.isArray(segmentos) && segmentos.length <= 80 &&
    segmentos.every(s => typeof s === 'string' && s.length > 0 && s !== '.' && s !== '..' && s.indexOf('\0') < 0)
  if (!validos) return 'El enlace no es de Conducto Archivos.'

  const lista = raices()
  if (!lista.length) {
    return 'No encontré la unidad "Conducto Archivos" en esta Mac. Abre Google Drive para escritorio con la cuenta que tiene la unidad compartida y vuelve a intentarlo.'
  }
  const mejor = lista.map(raiz => ({ raiz, ...ubicar(raiz, segmentos) })).sort((a, b) => b.encontrados - a.encontrados)[0]

  // Sólo se abre lo que está dentro de la unidad (aunque haya enlaces simbólicos de por medio).
  const raizReal = real(mejor.raiz)
  const destino = real(mejor.ruta)
  if (destino !== raizReal && !destino.startsWith(raizReal + '/')) return 'El archivo está fuera de Conducto Archivos.'

  const completo = mejor.encontrados === segmentos.length
  const extension = ObjC.unwrap($(destino).pathExtension).toLowerCase()
  const seguro = !PELIGROSAS.includes(extension) && !$.NSWorkspace.sharedWorkspace.isFilePackageAtPath(destino)
  const abrir = accion[1] === 'abrir' && completo && seguro
  const url = $.NSURL.fileURLWithPath(destino)

  if ($.NSProcessInfo.processInfo.environment.objectForKey('CONDUCTO_PRUEBA').isNil()) {
    if (abrir) $.NSWorkspace.sharedWorkspace.openURL(url)
    else $.NSWorkspace.sharedWorkspace.activateFileViewerSelectingURLs($.NSArray.arrayWithObject(url))
  } else {
    console.log((abrir ? 'abrir ' : 'mostrar ') + destino)
  }

  if (!completo) return '"' + segmentos[segmentos.length - 1] + '" todavía no aparece en el Drive de esta Mac (puede estar sincronizándose). Te abrí la carpeta más cercana.'
  return ''
}
JAVASCRIPT

mkdir -p "$(dirname "$APP")"
rm -rf "$APP"
osacompile -o "$APP" "$TMP/ayudante.applescript"
cp "$TMP/abrir.js" "$APP/Contents/Resources/abrir.js"

PLIST="$APP/Contents/Info.plist"
PB=/usr/libexec/PlistBuddy
$PB -c "Set :CFBundleIdentifier cloud.conductocrm.archivos" "$PLIST" 2>/dev/null || $PB -c "Add :CFBundleIdentifier string cloud.conductocrm.archivos" "$PLIST"
$PB -c "Delete :CFBundleURLTypes" "$PLIST" 2>/dev/null || true
$PB -c "Add :CFBundleURLTypes array" \
    -c "Add :CFBundleURLTypes:0 dict" \
    -c "Add :CFBundleURLTypes:0:CFBundleURLName string Conducto Archivos" \
    -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes array" \
    -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string conducto-archivos" "$PLIST"
$PB -c "Delete :LSUIElement" "$PLIST" 2>/dev/null || true
$PB -c "Add :LSUIElement bool true" "$PLIST"

# Al cambiar Info.plist hay que volver a firmar (firma local) o macOS no lo deja abrir.
codesign --force --deep --sign - "$APP" >/dev/null 2>&1 || true

if [ -z "${CONDUCTO_SIN_REGISTRO:-}" ]; then
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP"
fi

echo ""
echo "✅ Listo. El ayudante quedó en: $APP"
echo "   La primera vez que abras un archivo, Chrome preguntará si quieres abrir \"Conducto Archivos\":"
echo "   marca \"Permitir siempre\" y elige Abrir. Después ya no vuelve a preguntar."
