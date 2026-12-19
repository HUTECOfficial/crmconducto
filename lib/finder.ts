"use client"

import { useEffect, useState } from "react"
import type { ArchivoDrive } from "./drive-subida"

/**
 * En una Mac con el ayudante instalado (public/ayudante/instalar-mac.sh) los archivos de
 * Conducto Archivos se abren desde Google Drive para escritorio (Finder) y no en Drive web.
 * El navegador no puede abrir Finder por sí mismo: le pasa la ruta al ayudante con un enlace
 * conducto-archivos://.
 */
export const INSTALADOR_FINDER = "curl -fsSL https://www.conductocrm.cloud/ayudante/instalar-mac.sh | bash"

const CLAVE = "crm_abrir_en_finder"

/** "Seguros / 2026 VIGENTES" → ["Seguros", "2026 VIGENTES"] */
export const segmentosRuta = (ruta: string) => ruta.split(" / ").map(parte => parte.trim()).filter(Boolean)

export const segmentosArchivo = (archivo: Pick<ArchivoDrive, "ruta" | "nombre">) => [...segmentosRuta(archivo.ruta || ""), archivo.nombre]

export function abrirEnFinder(accion: "abrir" | "mostrar", segmentos: string[]) {
  window.location.href = `conducto-archivos://${accion}?r=${encodeURIComponent(JSON.stringify(segmentos))}`
}

/** Si esta computadora abre los archivos en Finder. Se recuerda por computadora. */
export function useFinder() {
  const [disponible, setDisponible] = useState(false)
  const [activo, setActivo] = useState(false)

  useEffect(() => {
    // Un iPad también dice "Mac", pero tiene pantalla táctil.
    const mac = /Mac/i.test(navigator.platform) && navigator.maxTouchPoints <= 1
    setDisponible(mac)
    try { setActivo(mac && localStorage.getItem(CLAVE) === "1") } catch { /* sin almacenamiento: queda apagado */ }
  }, [])

  const cambiar = (valor: boolean) => {
    setActivo(valor)
    try { localStorage.setItem(CLAVE, valor ? "1" : "0") } catch { /* sólo dura esta visita */ }
  }

  return { disponible, activo, cambiar }
}

export type EstadoFinder = ReturnType<typeof useFinder>
