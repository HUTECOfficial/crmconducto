"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Sidebar } from "@/components/sidebar"
import { PageHeader } from "@/components/page-header"
import { GlassCard } from "@/components/glass-card"
import { ProtectedRoute } from "@/components/protected-route"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import Link from "next/link"
import { ChevronRight, FolderOpen, HardDrive, Loader2, RefreshCw, Search, UserCheck } from "lucide-react"
import { toast } from "sonner"
import { useAuth } from "@/contexts/auth-context"
import { BarraProgreso, BotonSubir, ControlFinder, FilaArchivo, ZonaSoltar, useSubidaDrive } from "@/components/drive-archivos"
import type { ArchivoDrive as Archivo } from "@/lib/drive-subida"
import { abrirEnFinder, segmentosArchivo, segmentosRuta, useFinder } from "@/lib/finder"

interface Estado {
  completo: boolean
  ultima_sync: string | null
}

interface Respuesta {
  archivos: Archivo[]
  carpeta: Archivo | null
  estado: Estado | null
}

export default function ArchivosPage() {
  const { usuario } = useAuth()
  const finder = useFinder()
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
  const [clientesLigados, setClientesLigados] = useState<Array<{ id: string; nombre: string }>>([])

  const carpetaAbierta = useRef(carpetaId)
  carpetaAbierta.current = busquedaLimpia ? null : carpetaId
  const { subir, progreso, subiendo } = useSubidaDrive(busquedaLimpia ? null : carpetaId, usuario?.email, archivo => {
    cache.current.delete(`carpeta=${archivo.padre_id}`)
    // Aparece sin recargar si sigues en la carpeta donde se subió.
    if (archivo.padre_id !== carpetaAbierta.current) return
    setArchivos(actuales => [...actuales.filter(a => a.id !== archivo.id), archivo].sort((a, b) => Number(b.es_carpeta) - Number(a.es_carpeta) || a.nombre.localeCompare(b.nombre)))
  })

  // ¿De qué cliente es la carpeta abierta?
  useEffect(() => {
    setClientesLigados([])
    if (!usuario || !carpetaId || busquedaLimpia) return
    let vigente = true
    fetch(`/api/drive/clientes/?carpeta=${carpetaId}`, { headers: { "x-crm-usuario": usuario.email } })
      .then(respuesta => respuesta.json())
      .then(datos => { if (vigente) setClientesLigados(datos.clientes || []) })
      .catch(() => {})
    return () => { vigente = false }
  }, [usuario, carpetaId, busquedaLimpia])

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
    } else if (finder.activo) {
      abrirEnFinder("abrir", segmentosArchivo(archivo))
    } else if (archivo.enlace) {
      window.open(archivo.enlace, "_blank", "noopener")
    }
  }

  const mostrarEnFinder = finder.activo ? (archivo: Archivo) => abrirEnFinder("mostrar", segmentosArchivo(archivo)) : undefined
  // Desde una búsqueda, el nombre de la carpeta trae toda su ruta ("Seguros / 2026 VIGENTES / …").
  const carpetaEnFinder = () => abrirEnFinder("abrir", pila.flatMap(carpeta => segmentosRuta(carpeta.nombre)))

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
              <div className="flex flex-wrap gap-2">
                <ControlFinder finder={finder} />
                <Button variant="outline" className="gap-2" disabled={sincronizando} onClick={() => void sincronizar(true)}>
                  <RefreshCw className={`h-4 w-4 ${sincronizando ? "animate-spin" : ""}`} />
                  {sincronizando ? "Sincronizando…" : "Sincronizar"}
                </Button>
                <BotonSubir
                  subir={subir}
                  subiendo={subiendo}
                  deshabilitado={!carpetaId || !!busquedaLimpia}
                  titulo={!carpetaId || busquedaLimpia ? "Abre la carpeta donde quieres subir los archivos" : undefined}
                />
              </div>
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
                  {finder.activo && (
                    <Button variant="ghost" size="sm" className="ml-auto gap-1.5 h-8" onClick={carpetaEnFinder}>
                      <FolderOpen className="h-4 w-4" />Abrir carpeta en Finder
                    </Button>
                  )}
                </>
              )}
            </div>

            {clientesLigados.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {clientesLigados.map(cliente => (
                  <Link key={cliente.id} href={`/clientes/?cliente=${cliente.id}`} className="inline-flex items-center gap-1.5 rounded-full bg-green-500/10 px-3 py-1 text-xs font-medium text-green-700 dark:text-green-300 hover:bg-green-500/20">
                    <UserCheck className="h-3.5 w-3.5" />Carpeta del cliente {cliente.nombre}
                  </Link>
                ))}
              </div>
            )}

            <BarraProgreso progreso={progreso} />

            {estado && !estado.completo && (
              <p className="rounded-xl bg-primary/10 px-3 py-2 text-sm text-primary flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />Indexando la unidad por primera vez; puede tardar unos minutos y ya puedes ir buscando.
              </p>
            )}

            <ZonaSoltar activa={!!carpetaId && !busquedaLimpia} alSoltar={archivos => void subir(archivos)}>
              <div className="divide-y divide-border/60 min-h-[120px]">
                {cargando && !archivos.length ? (
                  <p className="py-10 text-center text-sm text-muted-foreground flex items-center justify-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Cargando…</p>
                ) : !archivos.length ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">{busquedaLimpia ? "Sin resultados" : carpetaId ? "Carpeta vacía: arrastra archivos aquí para subirlos" : "Carpeta vacía"}</p>
                ) : archivos.map(archivo => (
                  <FilaArchivo key={archivo.id} archivo={archivo} conRuta={!!busquedaLimpia} alAbrir={abrir} alMostrar={mostrarEnFinder} />
                ))}
              </div>
            </ZonaSoltar>
          </GlassCard>
        </main>
      </div>
    </ProtectedRoute>
  )
}
