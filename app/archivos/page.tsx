"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Sidebar } from "@/components/sidebar"
import { PageHeader } from "@/components/page-header"
import { GlassCard } from "@/components/glass-card"
import { ProtectedRoute } from "@/components/protected-route"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ChevronRight, Download, ExternalLink, File, FileImage, FileSpreadsheet, FileText, Folder, HardDrive, Loader2, RefreshCw, Search } from "lucide-react"
import { toast } from "sonner"
import { useAuth } from "@/contexts/auth-context"

interface Archivo {
  id: string
  nombre: string
  mime_type: string
  es_carpeta: boolean
  padre_id: string | null
  ruta: string
  tamano: number | null
  modificado_en: string | null
  modificado_por: string | null
  enlace: string | null
}

interface Estado {
  completo: boolean
  ultima_sync: string | null
}

interface Respuesta {
  archivos: Archivo[]
  carpeta: Archivo | null
  estado: Estado | null
}

const formatoTamano = (bytes: number | null) => {
  if (!bytes) return "—"
  const unidades = ["B", "KB", "MB", "GB"]
  let valor = bytes
  let i = 0
  while (valor >= 1024 && i < unidades.length - 1) { valor /= 1024; i++ }
  return `${valor.toFixed(valor < 10 && i > 0 ? 1 : 0)} ${unidades[i]}`
}

const formatoFecha = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" }) : "—"

function IconoArchivo({ archivo }: { archivo: Archivo }) {
  const clase = "h-5 w-5 shrink-0"
  if (archivo.es_carpeta) return <Folder className={`${clase} text-amber-500`} />
  if (archivo.mime_type === "application/pdf") return <FileText className={`${clase} text-red-500`} />
  if (archivo.mime_type.startsWith("image/")) return <FileImage className={`${clase} text-violet-500`} />
  if (/spreadsheet|excel|csv/.test(archivo.mime_type)) return <FileSpreadsheet className={`${clase} text-green-600`} />
  if (/document|word/.test(archivo.mime_type)) return <FileText className={`${clase} text-blue-500`} />
  return <File className={`${clase} text-muted-foreground`} />
}

// Los documentos nativos de Google (Docs, Hojas…) no se descargan directo: se abren en Drive.
const descargable = (archivo: Archivo) => !archivo.es_carpeta && !archivo.mime_type.startsWith("application/vnd.google-apps.")

export default function ArchivosPage() {
  const { usuario } = useAuth()
  const [busqueda, setBusqueda] = useState("")
  const [pila, setPila] = useState<Array<{ id: string; nombre: string }>>([])
  const [archivos, setArchivos] = useState<Archivo[]>([])
  const [estado, setEstado] = useState<Estado | null>(null)
  const [cargando, setCargando] = useState(true)
  const [sincronizando, setSincronizando] = useState(false)
  // Las carpetas ya abiertas se muestran al instante al regresar.
  const cache = useRef(new Map<string, Archivo[]>())
  const consultaActual = useRef("")

  const carpetaId = pila[pila.length - 1]?.id || null
  const busquedaLimpia = busqueda.trim()

  const cargar = useCallback(async (forzar = false) => {
    if (!usuario) return
    const parametros = busquedaLimpia ? `q=${encodeURIComponent(busquedaLimpia)}` : carpetaId ? `carpeta=${carpetaId}` : ""
    consultaActual.current = parametros
    const enCache = cache.current.get(parametros)
    if (enCache && !forzar) { setArchivos(enCache); setCargando(false) } else setCargando(true)
    try {
      const respuesta = await fetch(`/api/drive/?${parametros}`, { headers: { "x-crm-usuario": usuario.email } })
      const datos: Respuesta & { error?: string } = await respuesta.json()
      if (!respuesta.ok) throw new Error(datos.error || "No se pudieron cargar los archivos")
      cache.current.set(parametros, datos.archivos)
      if (consultaActual.current !== parametros) return
      setArchivos(datos.archivos)
      setEstado(datos.estado)
    } catch (error: any) {
      if (consultaActual.current === parametros) toast.error(error.message)
    } finally {
      if (consultaActual.current === parametros) setCargando(false)
    }
  }, [usuario, busquedaLimpia, carpetaId])

  useEffect(() => {
    const espera = setTimeout(() => void cargar(), busquedaLimpia ? 180 : 0)
    return () => clearTimeout(espera)
  }, [cargar, busquedaLimpia])

  const cargarRef = useRef(cargar)
  cargarRef.current = cargar

  // Al abrir la pantalla, trae los cambios de Drive. La primera vez indexa la unidad por partes.
  const sincronizar = useCallback(async (manual = false) => {
    if (!usuario) return
    setSincronizando(true)
    try {
      for (let vuelta = 0; vuelta < 40; vuelta++) {
        const respuesta = await fetch("/api/drive/sincronizar/", { method: "POST", headers: { "x-crm-usuario": usuario.email } })
        const datos = await respuesta.json().catch(() => ({}))
        if (!respuesta.ok) throw new Error(datos.error || "No se pudo sincronizar con Drive")
        if (datos.procesados > 0 || manual) { cache.current.clear(); await cargarRef.current(true) }
        if (datos.estado !== "en-curso") break
      }
      if (manual) toast.success("Archivos al día")
    } catch (error: any) {
      toast.error(error.message)
    } finally {
      setSincronizando(false)
    }
  }, [usuario])

  const sincronizarRef = useRef(sincronizar)
  sincronizarRef.current = sincronizar
  useEffect(() => { if (usuario) void sincronizarRef.current() }, [usuario])

  const abrir = (archivo: Archivo) => {
    if (archivo.es_carpeta) {
      setPila(actual => busquedaLimpia
        ? [{ id: archivo.id, nombre: archivo.ruta ? `${archivo.ruta} / ${archivo.nombre}` : archivo.nombre }]
        : [...actual, { id: archivo.id, nombre: archivo.nombre }])
      setBusqueda("")
    } else if (archivo.enlace) {
      window.open(archivo.enlace, "_blank", "noopener")
    }
  }

  return (
    <ProtectedRoute>
      <div className="min-h-screen bg-background">
        <Sidebar />
        <main className="main-content-aligned">
          <PageHeader
            title="Archivos"
            subtitle="Unidad compartida Conducto Archivos (Google Drive)"
            showSearch={false}
            action={
              <Button variant="outline" className="gap-2" disabled={sincronizando} onClick={() => void sincronizar(true)}>
                <RefreshCw className={`h-4 w-4 ${sincronizando ? "animate-spin" : ""}`} />
                {sincronizando ? "Sincronizando…" : "Sincronizar"}
              </Button>
            }
          />

          <GlassCard className="p-4 md:p-6 space-y-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                autoFocus
                value={busqueda}
                onChange={evento => setBusqueda(evento.target.value)}
                placeholder="Busca en toda la unidad: nombre del cliente, póliza, carpeta…"
                className="pl-9 h-11"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1 text-sm">
              {busquedaLimpia ? (
                <span className="text-muted-foreground">{cargando ? "Buscando…" : `${archivos.length}${archivos.length === 80 ? "+" : ""} resultados en toda la unidad`}</span>
              ) : (
                <>
                  <button className="flex items-center gap-1 rounded-md px-2 py-1 hover:bg-muted" onClick={() => setPila([])}>
                    <HardDrive className="h-4 w-4" />Conducto Archivos
                  </button>
                  {pila.map((carpeta, i) => (
                    <span key={carpeta.id} className="flex items-center gap-1">
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      <button className="rounded-md px-2 py-1 hover:bg-muted" onClick={() => setPila(pila.slice(0, i + 1))}>{carpeta.nombre}</button>
                    </span>
                  ))}
                </>
              )}
            </div>

            {estado && !estado.completo && (
              <p className="rounded-xl bg-primary/10 px-3 py-2 text-sm text-primary flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />Indexando la unidad por primera vez; puede tardar unos minutos y ya puedes ir buscando.
              </p>
            )}

            <div className="divide-y divide-border/60">
              {cargando && !archivos.length ? (
                <p className="py-10 text-center text-sm text-muted-foreground flex items-center justify-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Cargando…</p>
              ) : !archivos.length ? (
                <p className="py-10 text-center text-sm text-muted-foreground">{busquedaLimpia ? "Sin resultados" : "Carpeta vacía"}</p>
              ) : archivos.map(archivo => (
                <div key={archivo.id} className="group flex items-center gap-3 py-2.5 px-2 rounded-lg hover:bg-muted/50 cursor-pointer" onClick={() => abrir(archivo)}>
                  <IconoArchivo archivo={archivo} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{archivo.nombre}</p>
                    {busquedaLimpia && archivo.ruta && <p className="truncate text-xs text-muted-foreground">{archivo.ruta}</p>}
                  </div>
                  <span className="hidden md:block w-36 truncate text-xs text-muted-foreground">{archivo.modificado_por || ""}</span>
                  <span className="hidden sm:block w-24 text-xs text-muted-foreground">{formatoFecha(archivo.modificado_en)}</span>
                  <span className="hidden sm:block w-16 text-right text-xs text-muted-foreground">{archivo.es_carpeta ? "" : formatoTamano(archivo.tamano)}</span>
                  <div className="flex w-16 justify-end gap-1" onClick={evento => evento.stopPropagation()}>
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
              ))}
            </div>
          </GlassCard>
        </main>
      </div>
    </ProtectedRoute>
  )
}
