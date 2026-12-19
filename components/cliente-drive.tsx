"use client"

import { useCallback, useEffect, useState } from "react"
import { Check, ChevronRight, FolderOpen, FolderPlus, HardDrive, Link2, Loader2, Search, Unlink, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/contexts/auth-context"
import { BarraProgreso, BotonSubir, FilaArchivo, IconoArchivo, ZonaSoltar, useSubidaDrive } from "@/components/drive-archivos"
import type { ArchivoDrive } from "@/lib/drive-subida"
import { abrirEnFinder, segmentosArchivo, useFinder } from "@/lib/finder"

interface Liga {
  carpeta_id: string
  estado: "confirmado" | "sugerido"
  origen: "nombre" | "palabras" | "poliza" | "manual"
  detalle: string | null
  carpeta: ArchivoDrive
}

const MOTIVO: Record<Liga["origen"], string> = {
  nombre: "mismo nombre",
  palabras: "nombre parecido",
  poliza: "trae su número de póliza",
  manual: "ligada a mano",
}

/** Carpeta del cliente en Conducto Archivos: sus archivos, subir más y ligar la carpeta correcta. */
export function ClienteDrive({ clienteId }: { clienteId: string }) {
  const { usuario } = useAuth()
  const [ligas, setLigas] = useState<Liga[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [buscando, setBuscando] = useState(false)

  const encabezados = useCallback((): Record<string, string> => ({ "Content-Type": "application/json", "x-crm-usuario": usuario?.email || "" }), [usuario])

  useEffect(() => {
    if (!usuario) return
    let vigente = true
    setLigas(null)
    setError(null)
    fetch(`/api/drive/clientes/?cliente=${clienteId}`, { headers: encabezados() })
      .then(async respuesta => {
        const datos = await respuesta.json().catch(() => ({}))
        if (!respuesta.ok) throw new Error(datos.error || "No se pudo consultar Drive")
        if (vigente) setLigas(datos.ligas)
      })
      .catch(e => { if (vigente) setError(e.message) })
    return () => { vigente = false }
  }, [clienteId, usuario, encabezados])

  const cambiar = async (cuerpo: Record<string, unknown>, aviso: string) => {
    setGuardando(true)
    try {
      const respuesta = await fetch("/api/drive/clientes/", { method: "POST", headers: encabezados(), body: JSON.stringify({ cliente: clienteId, ...cuerpo }) })
      const datos = await respuesta.json().catch(() => ({}))
      if (!respuesta.ok) throw new Error(datos.error || "No se pudo guardar")
      setLigas(datos.ligas)
      setBuscando(false)
      toast.success(aviso)
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setGuardando(false)
    }
  }

  if (error) return <p className="text-xs text-muted-foreground">Drive no disponible: {error}</p>
  if (!ligas) return <p className="text-xs text-muted-foreground flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" />Buscando su carpeta en Drive…</p>

  const confirmadas = ligas.filter(liga => liga.estado === "confirmado")
  const sugeridas = ligas.filter(liga => liga.estado === "sugerido")

  return (
    <div className="space-y-3">
      {sugeridas.map(liga => (
        <div key={liga.carpeta_id} className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 space-y-2">
          <p className="text-xs text-amber-700 dark:text-amber-300">¿Es su carpeta? ({liga.detalle && liga.origen === "poliza" ? liga.detalle : MOTIVO[liga.origen]})</p>
          <div className="flex items-center gap-2 text-sm">
            <IconoArchivo archivo={liga.carpeta} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{liga.carpeta.nombre}</p>
              <p className="truncate text-xs text-muted-foreground">{liga.carpeta.ruta}</p>
            </div>
            <Button size="sm" className="gap-1" disabled={guardando} onClick={() => void cambiar({ carpeta: liga.carpeta_id, estado: "confirmado" }, "Carpeta ligada al cliente")}>
              <Check className="h-3.5 w-3.5" />Sí
            </Button>
            <Button size="sm" variant="outline" className="gap-1" disabled={guardando} onClick={() => void cambiar({ carpeta: liga.carpeta_id, estado: "descartado" }, "Listo, no se volverá a sugerir")}>
              <X className="h-3.5 w-3.5" />No
            </Button>
          </div>
        </div>
      ))}

      {confirmadas.map(liga => (
        <ExploradorCarpeta
          key={liga.carpeta_id}
          liga={liga}
          email={usuario?.email}
          desligar={() => void cambiar({ carpeta: liga.carpeta_id, estado: "descartado" }, "Carpeta desligada")}
          guardando={guardando}
        />
      ))}

      {!confirmadas.length && !sugeridas.length && !buscando && (
        <p className="text-xs text-muted-foreground">No encontré su carpeta en Drive automáticamente.</p>
      )}

      {buscando ? (
        <BuscadorCarpetas
          email={usuario?.email}
          ligar={carpeta => void cambiar({ carpeta: carpeta.id, estado: "confirmado" }, "Carpeta ligada al cliente")}
          cerrar={() => setBuscando(false)}
          guardando={guardando}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setBuscando(true)}>
            <Link2 className="h-3.5 w-3.5" />{confirmadas.length ? "Ligar otra carpeta" : "Buscar su carpeta"}
          </Button>
          {!confirmadas.length && (
            <Button size="sm" variant="outline" className="gap-1.5" disabled={guardando} onClick={() => void cambiar({ crearCarpeta: true }, "Carpeta creada en Seguros / AAAAA VIGENTES")}>
              <FolderPlus className="h-3.5 w-3.5" />Crear su carpeta
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

function ExploradorCarpeta({ liga, email, desligar, guardando }: { liga: Liga; email?: string; desligar: () => void; guardando: boolean }) {
  const [pila, setPila] = useState([{ id: liga.carpeta_id, nombre: liga.carpeta.nombre }])
  const [archivos, setArchivos] = useState<ArchivoDrive[] | null>(null)
  const actual = pila[pila.length - 1]
  // La preferencia "Abrir en Finder" se elige en la pantalla Archivos y se recuerda en esta computadora.
  const finder = useFinder()

  useEffect(() => {
    if (!email) return
    let vigente = true
    setArchivos(null)
    fetch(`/api/drive/?carpeta=${actual.id}`, { headers: { "x-crm-usuario": email } })
      .then(respuesta => respuesta.json())
      .then(datos => { if (vigente) setArchivos(datos.archivos || []) })
      .catch(() => { if (vigente) setArchivos([]) })
    return () => { vigente = false }
  }, [actual.id, email])

  const { subir, progreso, subiendo } = useSubidaDrive(actual.id, email, archivo => {
    setArchivos(lista => lista && archivo.padre_id === actual.id ? [...lista.filter(a => a.id !== archivo.id), archivo] : lista)
  })

  const abrir = (archivo: ArchivoDrive) => {
    if (archivo.es_carpeta) setPila(p => [...p, { id: archivo.id, nombre: archivo.nombre }])
    else if (finder.activo) abrirEnFinder("abrir", segmentosArchivo(archivo))
    else if (archivo.enlace) window.open(archivo.enlace, "_blank", "noopener")
  }
  const mostrarEnFinder = finder.activo ? (archivo: ArchivoDrive) => abrirEnFinder("mostrar", segmentosArchivo(archivo)) : undefined
  const carpetaEnFinder = () => abrirEnFinder("abrir", [...segmentosArchivo(liga.carpeta), ...pila.slice(1).map(carpeta => carpeta.nombre)])

  return (
    <div className="rounded-xl border border-border/60 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-0.5 text-xs">
          <HardDrive className="h-3.5 w-3.5 text-muted-foreground mr-1" />
          {pila.map((carpeta, i) => (
            <span key={carpeta.id} className="flex items-center gap-0.5 min-w-0">
              {i > 0 && <ChevronRight className="h-3 w-3 text-muted-foreground" />}
              <button className="truncate max-w-[180px] rounded px-1 py-0.5 hover:bg-muted font-medium" onClick={() => setPila(pila.slice(0, i + 1))}>{carpeta.nombre}</button>
            </span>
          ))}
        </div>
        <div className="flex shrink-0 gap-1">
          {finder.activo && (
            <Button size="icon" variant="ghost" className="h-9 w-9" title="Abrir carpeta en Finder" onClick={carpetaEnFinder}>
              <FolderOpen className="h-4 w-4" />
            </Button>
          )}
          <BotonSubir subir={subir} subiendo={subiendo} />
          <Button size="icon" variant="ghost" className="h-9 w-9" title="No es su carpeta: desligar" disabled={guardando} onClick={desligar}>
            <Unlink className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <BarraProgreso progreso={progreso} />
      <ZonaSoltar activa alSoltar={lista => void subir(lista)}>
        <div className="max-h-64 overflow-y-auto divide-y divide-border/60">
          {archivos === null ? (
            <p className="py-6 text-center text-xs text-muted-foreground flex items-center justify-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" />Cargando…</p>
          ) : !archivos.length ? (
            <p className="py-6 text-center text-xs text-muted-foreground">Carpeta vacía: arrastra aquí recibos, pólizas o lo que quieras subir</p>
          ) : archivos.map(archivo => <FilaArchivo key={archivo.id} archivo={archivo} compacta alAbrir={abrir} alMostrar={mostrarEnFinder} />)}
        </div>
      </ZonaSoltar>
    </div>
  )
}

function BuscadorCarpetas({ email, ligar, cerrar, guardando }: { email?: string; ligar: (carpeta: ArchivoDrive) => void; cerrar: () => void; guardando: boolean }) {
  const [texto, setTexto] = useState("")
  const [resultados, setResultados] = useState<ArchivoDrive[]>([])
  const [cargando, setCargando] = useState(false)

  useEffect(() => {
    const consulta = texto.trim()
    if (!email || consulta.length < 2) { setResultados([]); return }
    let vigente = true
    const espera = setTimeout(async () => {
      setCargando(true)
      try {
        const respuesta = await fetch(`/api/drive/?q=${encodeURIComponent(consulta)}`, { headers: { "x-crm-usuario": email } })
        const datos = await respuesta.json()
        if (vigente) setResultados((datos.archivos || []).filter((a: ArchivoDrive) => a.es_carpeta).slice(0, 20))
      } finally {
        if (vigente) setCargando(false)
      }
    }, 200)
    return () => { vigente = false; clearTimeout(espera) }
  }, [texto, email])

  return (
    <div className="rounded-xl border border-border/60 p-3 space-y-2">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input autoFocus value={texto} onChange={e => setTexto(e.target.value)} placeholder="Nombre de la carpeta o número de póliza" className="pl-8 h-9 text-sm" />
        </div>
        <Button size="sm" variant="ghost" onClick={cerrar}>Cancelar</Button>
      </div>
      <div className="max-h-56 overflow-y-auto">
        {cargando && !resultados.length && <p className="py-3 text-center text-xs text-muted-foreground">Buscando…</p>}
        {!cargando && texto.trim().length >= 2 && !resultados.length && <p className="py-3 text-center text-xs text-muted-foreground">Sin carpetas con ese nombre</p>}
        {resultados.map(carpeta => (
          <div key={carpeta.id} className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-muted/50">
            <IconoArchivo archivo={carpeta} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{carpeta.nombre}</p>
              <p className="truncate text-xs text-muted-foreground">{carpeta.ruta || "Conducto Archivos"}</p>
            </div>
            <Button size="sm" disabled={guardando} onClick={() => ligar(carpeta)}>Ligar</Button>
          </div>
        ))}
      </div>
    </div>
  )
}
