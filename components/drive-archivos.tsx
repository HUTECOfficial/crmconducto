"use client"

import { useRef, useState, type DragEvent, type ReactNode } from "react"
import { Copy, Download, ExternalLink, File, FileImage, FileSpreadsheet, FileText, Folder, FolderOpen, HelpCircle, Loader2, Upload } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import { subirArchivoDrive, type ArchivoDrive } from "@/lib/drive-subida"
import { INSTALADOR_FINDER, type EstadoFinder } from "@/lib/finder"

export const formatoTamano = (bytes: number | null) => {
  if (!bytes) return "—"
  const unidades = ["B", "KB", "MB", "GB"]
  let valor = bytes
  let i = 0
  while (valor >= 1024 && i < unidades.length - 1) { valor /= 1024; i++ }
  return `${valor.toFixed(valor < 10 && i > 0 ? 1 : 0)} ${unidades[i]}`
}

export const formatoFecha = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" }) : "—"

export function IconoArchivo({ archivo }: { archivo: ArchivoDrive }) {
  const clase = "h-5 w-5 shrink-0"
  if (archivo.es_carpeta) return <Folder className={`${clase} text-amber-500`} />
  if (archivo.mime_type === "application/pdf") return <FileText className={`${clase} text-red-500`} />
  if (archivo.mime_type.startsWith("image/")) return <FileImage className={`${clase} text-violet-500`} />
  if (/spreadsheet|excel|csv/.test(archivo.mime_type)) return <FileSpreadsheet className={`${clase} text-green-600`} />
  if (/document|word/.test(archivo.mime_type)) return <FileText className={`${clase} text-blue-500`} />
  return <File className={`${clase} text-muted-foreground`} />
}

// Los documentos nativos de Google (Docs, Hojas…) no se descargan directo: se abren en Drive.
const descargable = (archivo: ArchivoDrive) => !archivo.es_carpeta && !archivo.mime_type.startsWith("application/vnd.google-apps.")

/**
 * Una fila de archivo o carpeta. `compacta` oculta quién y cuándo (para espacios angostos);
 * `alMostrar` agrega el botón "Mostrar en Finder".
 */
export function FilaArchivo({ archivo, conRuta, compacta, alAbrir, alMostrar }: {
  archivo: ArchivoDrive
  conRuta?: boolean
  compacta?: boolean
  alAbrir: (archivo: ArchivoDrive) => void
  alMostrar?: (archivo: ArchivoDrive) => void
}) {
  return (
    <div className="group flex items-center gap-3 py-2.5 px-2 rounded-lg hover:bg-muted/50 cursor-pointer" onClick={() => alAbrir(archivo)}>
      <IconoArchivo archivo={archivo} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{archivo.nombre}</p>
        {conRuta && archivo.ruta && <p className="truncate text-xs text-muted-foreground">{archivo.ruta}</p>}
      </div>
      {!compacta && <span className="hidden md:block w-36 truncate text-xs text-muted-foreground">{archivo.modificado_por || ""}</span>}
      <span className={`${compacta ? "hidden md:block" : "hidden sm:block"} w-24 text-xs text-muted-foreground`}>{formatoFecha(archivo.modificado_en)}</span>
      {!compacta && <span className="hidden sm:block w-16 text-right text-xs text-muted-foreground">{archivo.es_carpeta ? "" : formatoTamano(archivo.tamano)}</span>}
      <div className={`flex ${alMostrar ? "w-24" : "w-16"} justify-end gap-1`} onClick={evento => evento.stopPropagation()}>
        {alMostrar && (
          <Button variant="ghost" size="icon" className="h-8 w-8" title="Mostrar en Finder" onClick={() => alMostrar(archivo)}>
            <FolderOpen className="h-4 w-4" />
          </Button>
        )}
        {descargable(archivo) && (
          <Button asChild variant="ghost" size="icon" className="h-8 w-8" title="Descargar">
            <a href={`https://drive.google.com/uc?export=download&id=${archivo.id}`} target="_blank" rel="noreferrer"><Download className="h-4 w-4" /></a>
          </Button>
        )}
        {archivo.enlace && (
          <Button asChild variant="ghost" size="icon" className="h-8 w-8" title="Abrir en Drive">
            <a href={archivo.enlace} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" /></a>
          </Button>
        )}
      </div>
    </div>
  )
}

/** Sube archivos (uno tras otro) a una carpeta y avisa cada que termina uno. */
export function useSubidaDrive(carpetaId: string | null, email: string | undefined, alSubir: (archivo: ArchivoDrive) => void) {
  const [progreso, setProgreso] = useState<{ nombre: string; fraccion: number; restantes: number } | null>(null)

  const subir = async (lista: FileList | File[] | null) => {
    const archivos = Array.from(lista || [])
    if (!archivos.length || !email) return
    if (!carpetaId) { toast.error("Abre una carpeta para subir ahí los archivos"); return }
    let subidos = 0
    for (const [i, archivo] of archivos.entries()) {
      setProgreso({ nombre: archivo.name, fraccion: 0, restantes: archivos.length - i - 1 })
      try {
        alSubir(await subirArchivoDrive(archivo, carpetaId, email, fraccion => setProgreso({ nombre: archivo.name, fraccion, restantes: archivos.length - i - 1 })))
        subidos++
      } catch (error: any) {
        toast.error(error.message)
      }
    }
    setProgreso(null)
    if (subidos) toast.success(subidos === 1 ? "Archivo subido a Drive" : `${subidos} archivos subidos a Drive`)
  }

  return { subir, progreso, subiendo: !!progreso }
}

export function BotonSubir({ subir, subiendo, deshabilitado, titulo }: {
  subir: (archivos: FileList | null) => void
  subiendo: boolean
  deshabilitado?: boolean
  titulo?: string
}) {
  const entrada = useRef<HTMLInputElement>(null)
  return (
    <>
      <input ref={entrada} type="file" multiple className="hidden" onChange={evento => { subir(evento.target.files); evento.target.value = "" }} />
      <Button className="gap-2" disabled={subiendo || deshabilitado} title={titulo} onClick={() => entrada.current?.click()}>
        {subiendo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
        Subir archivos
      </Button>
    </>
  )
}

export function BarraProgreso({ progreso }: { progreso: { nombre: string; fraccion: number; restantes: number } | null }) {
  if (!progreso) return null
  return (
    <div className="rounded-xl bg-primary/10 px-3 py-2 text-sm space-y-1.5">
      <p className="flex items-center gap-2 text-primary">
        <Loader2 className="h-4 w-4 animate-spin shrink-0" />
        <span className="truncate">Subiendo {progreso.nombre}… {Math.round(progreso.fraccion * 100)}%{progreso.restantes ? ` · faltan ${progreso.restantes}` : ""}</span>
      </p>
      <div className="h-1.5 rounded-full bg-primary/20 overflow-hidden">
        <div className="h-full bg-primary transition-all" style={{ width: `${progreso.fraccion * 100}%` }} />
      </div>
    </div>
  )
}

/** Permite soltar archivos encima; `activa` en falso la apaga (p. ej. en resultados de búsqueda). */
export function ZonaSoltar({ activa, alSoltar, children }: { activa: boolean; alSoltar: (archivos: FileList) => void; children: ReactNode }) {
  const [encima, setEncima] = useState(false)
  const conArchivos = (evento: DragEvent) => Array.from(evento.dataTransfer.types).includes("Files")
  return (
    <div
      className={`relative rounded-xl transition-colors ${encima ? "ring-2 ring-primary bg-primary/5" : ""}`}
      onDragOver={evento => { if (!activa || !conArchivos(evento)) return; evento.preventDefault(); setEncima(true) }}
      onDragLeave={evento => { if (!evento.currentTarget.contains(evento.relatedTarget as Node)) setEncima(false) }}
      onDrop={evento => { if (!activa || !conArchivos(evento)) return; evento.preventDefault(); setEncima(false); alSoltar(evento.dataTransfer.files) }}
    >
      {encima && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-background/70 text-sm font-medium text-primary">
          <Upload className="h-5 w-5 mr-2" />Suelta aquí para subir a esta carpeta
        </div>
      )}
      {children}
    </div>
  )
}

/** Interruptor "Abrir en Finder" (sólo en Mac) con las instrucciones para instalar el ayudante. */
export function ControlFinder({ finder }: { finder: EstadoFinder }) {
  const [ayuda, setAyuda] = useState(false)
  if (!finder.disponible) return null

  const copiar = () => {
    navigator.clipboard.writeText(INSTALADOR_FINDER)
      .then(() => toast.success("Comando copiado"))
      .catch(() => toast.error("No se pudo copiar; selecciónalo y cópialo a mano"))
  }

  return (
    <>
      <div className="flex items-center gap-1 rounded-lg border border-border/60 pl-3 pr-1 h-10">
        <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
          <Switch checked={finder.activo} onCheckedChange={valor => { finder.cambiar(valor); if (valor) setAyuda(true) }} />
          Abrir en Finder
        </label>
        <Button variant="ghost" size="icon" className="h-8 w-8" title="Cómo instalarlo" onClick={() => setAyuda(true)}>
          <HelpCircle className="h-4 w-4" />
        </Button>
      </div>

      <Dialog open={ayuda} onOpenChange={setAyuda}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Abrir los archivos en Finder</DialogTitle>
            <DialogDescription>Se hace una sola vez en cada Mac. Después, al elegir un archivo se abre desde tu Drive y no en Chrome.</DialogDescription>
          </DialogHeader>
          <ol className="space-y-4 text-sm list-decimal pl-5">
            <li>
              Abre <b>Google Drive para escritorio</b> con la cuenta que ve la unidad. En Finder debe aparecer
              <span className="whitespace-nowrap"> Google Drive › Unidades compartidas › Conducto Archivos</span>.
            </li>
            <li className="space-y-2">
              <p>Abre <b>Terminal</b>, pega este comando y presiona Enter:</p>
              <div className="flex items-start gap-2">
                <code className="flex-1 rounded-lg bg-muted px-3 py-2 text-xs break-all select-all">{INSTALADOR_FINDER}</code>
                <Button variant="outline" size="icon" className="h-8 w-8 shrink-0" title="Copiar" onClick={copiar}>
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
            </li>
            <li>
              La primera vez que abras un archivo, Chrome preguntará si quieres abrir <b>Conducto Archivos</b>:
              marca <b>Permitir siempre</b> y elige <b>Abrir</b>. Ya no vuelve a preguntar.
            </li>
          </ol>
          <p className="text-xs text-muted-foreground">El botón de la flecha (↗) en cada archivo sigue abriendo Drive en el navegador por si lo necesitas.</p>
        </DialogContent>
      </Dialog>
    </>
  )
}
