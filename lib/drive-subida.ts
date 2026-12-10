"use client"

/** Lo que regresa /api/drive (fila del índice de Conducto Archivos). */
export interface ArchivoDrive {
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

export const MAX_SUBIDA_MB = 500

/**
 * Sube un archivo a una carpeta de Conducto Archivos: el CRM abre la subida y el navegador manda
 * los bytes directo a Google (Vercel no acepta cuerpos de más de 4.5 MB). Al terminar, el CRM lo
 * agrega al índice para que aparezca de inmediato.
 */
export async function subirArchivoDrive(
  archivo: File,
  carpetaId: string,
  email: string,
  alProgreso?: (fraccion: number) => void,
): Promise<ArchivoDrive> {
  if (archivo.size > MAX_SUBIDA_MB * 1024 * 1024) throw new Error(`${archivo.name} pesa más de ${MAX_SUBIDA_MB} MB`)
  if (!archivo.size) throw new Error(`${archivo.name} está vacío`)

  const inicio = await fetch("/api/drive/subir/", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-crm-usuario": email },
    body: JSON.stringify({ nombre: archivo.name, tipo: archivo.type, tamano: archivo.size, carpetaId }),
  })
  const sesion = await inicio.json().catch(() => ({}))
  if (!inicio.ok) throw new Error(sesion.error || "No se pudo iniciar la subida")

  const subido = await new Promise<{ id: string }>((resolver, rechazar) => {
    const xhr = new XMLHttpRequest()
    xhr.open("PUT", sesion.url)
    xhr.upload.onprogress = evento => { if (evento.lengthComputable) alProgreso?.(evento.loaded / evento.total) }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try { resolver(JSON.parse(xhr.responseText)) } catch { rechazar(new Error("Google no confirmó la subida")) }
      } else rechazar(new Error(`Google rechazó ${archivo.name} (${xhr.status})`))
    }
    xhr.onerror = () => rechazar(new Error(`Se cortó la conexión al subir ${archivo.name}`))
    xhr.send(archivo)
  })

  const registro = await fetch("/api/drive/subir/", {
    method: "PUT",
    headers: { "Content-Type": "application/json", "x-crm-usuario": email },
    body: JSON.stringify({ id: subido.id }),
  })
  const datos = await registro.json().catch(() => ({}))
  if (!registro.ok) throw new Error(datos.error || "El archivo se subió pero no se pudo registrar; aparecerá al sincronizar")
  return datos.archivo
}
