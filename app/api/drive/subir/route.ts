import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { usuarios } from "@/data/usuarios"
import { supabaseServidor } from "@/lib/supabase-servidor"
import { idUnidadDrive, iniciarSubida, obtenerArchivo } from "@/lib/google-drive"
import { indexarArchivo } from "@/lib/drive-indice"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const MAX_BYTES = 500 * 1024 * 1024

const usuarioActivo = (request: NextRequest) => {
  const email = request.headers.get("x-crm-usuario")?.toLowerCase() || ""
  return usuarios.find(u => u.email.toLowerCase() === email && u.activo)
}

const Inicio = z.object({
  nombre: z.string().trim().min(1).max(250),
  tipo: z.string().max(200).default(""),
  tamano: z.number().int().positive().max(MAX_BYTES),
  carpetaId: z.string().min(5).max(100),
})

/** Paso 1: abre la subida en la carpeta indicada y regresa la URL a la que el navegador manda el archivo. */
export async function POST(request: NextRequest) {
  const usuario = usuarioActivo(request)
  if (!usuario) return NextResponse.json({ error: "Inicia sesión en el CRM" }, { status: 401 })
  const datos = Inicio.safeParse(await request.json().catch(() => null))
  if (!datos.success) return NextResponse.json({ error: "Archivo inválido (máximo 500 MB)" }, { status: 400 })
  try {
    // Sólo carpetas de nuestra unidad que ya están en el índice.
    const { data: carpeta } = await supabaseServidor().from("drive_archivos").select("id").eq("id", datos.data.carpetaId).eq("es_carpeta", true).maybeSingle()
    if (!carpeta) return NextResponse.json({ error: "Esa carpeta no existe en Conducto Archivos" }, { status: 404 })
    const url = await iniciarSubida({
      nombre: datos.data.nombre,
      tipo: datos.data.tipo,
      tamano: datos.data.tamano,
      padreId: carpeta.id,
      descripcion: `Subido desde Conducto CRM por ${usuario.nombre}`,
      origen: request.headers.get("origin") || undefined,
    })
    return NextResponse.json({ url })
  } catch (error: any) {
    console.error("Subir a Drive:", error)
    return NextResponse.json({ error: error?.message || "No se pudo iniciar la subida" }, { status: 503 })
  }
}

/** Paso 2: el navegador avisa que terminó; se agrega al índice para que aparezca sin esperar. */
export async function PUT(request: NextRequest) {
  if (!usuarioActivo(request)) return NextResponse.json({ error: "Inicia sesión en el CRM" }, { status: 401 })
  const datos = z.object({ id: z.string().min(5).max(100) }).safeParse(await request.json().catch(() => null))
  if (!datos.success) return NextResponse.json({ error: "Falta el id" }, { status: 400 })
  try {
    const archivo = await obtenerArchivo(datos.data.id)
    if (archivo.driveId !== idUnidadDrive()) return NextResponse.json({ error: "Ese archivo no es de Conducto Archivos" }, { status: 404 })
    return NextResponse.json({ archivo: await indexarArchivo(supabaseServidor(), archivo) })
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "No se pudo registrar el archivo" }, { status: 503 })
  }
}
