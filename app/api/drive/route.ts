import { NextResponse, type NextRequest } from "next/server"
import { usuarios } from "@/data/usuarios"
import { supabaseServidor } from "@/lib/supabase-servidor"
import { COLUMNAS_INDICE, buscarEnIndice, contenidoCarpeta } from "@/lib/drive-indice"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * Archivos de la unidad "Conducto Archivos", servidos desde el índice en Supabase:
 * `?q=` busca en toda la unidad; `?carpeta=<id>` lista una carpeta (sin parámetros, la raíz).
 */
export async function GET(request: NextRequest) {
  const email = request.headers.get("x-crm-usuario")?.toLowerCase() || ""
  if (!usuarios.some(u => u.email.toLowerCase() === email && u.activo)) {
    return NextResponse.json({ error: "Inicia sesión en el CRM" }, { status: 401 })
  }
  const parametros = request.nextUrl.searchParams
  const busqueda = parametros.get("q")?.trim() || ""
  const carpetaId = parametros.get("carpeta") || null

  try {
    const db = supabaseServidor()
    const [archivos, carpeta, estado] = await Promise.all([
      busqueda ? buscarEnIndice(db, busqueda) : contenidoCarpeta(db, carpetaId),
      carpetaId && !busqueda
        ? db.from("drive_archivos").select(COLUMNAS_INDICE).eq("id", carpetaId).maybeSingle().then(r => r.data)
        : null,
      db.from("drive_sync_estado").select("completo, ultima_sync").eq("id", 1).maybeSingle().then(r => r.data),
    ])
    return NextResponse.json({ archivos, carpeta, estado })
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "No disponible" }, { status: 503 })
  }
}
