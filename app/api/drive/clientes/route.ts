import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { usuarios } from "@/data/usuarios"
import { supabaseServidor } from "@/lib/supabase-servidor"
import { crearCarpeta } from "@/lib/google-drive"
import { indexarArchivo } from "@/lib/drive-indice"
import { carpetasDeClientes, ligasDeCliente, olvidarCarpetasDeClientes, sugerirParaCliente } from "@/lib/drive-clientes"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const usuarioActivo = (request: NextRequest) => {
  const email = request.headers.get("x-crm-usuario")?.toLowerCase() || ""
  return usuarios.find(u => u.email.toLowerCase() === email && u.activo)
}

/**
 * Carpetas de Drive del cliente (`?cliente=`): confirmadas y sugeridas. La primera vez que se
 * consulta un cliente sin ligas, se calculan sugerencias por nombre y por número de póliza.
 * Con `?carpeta=` regresa los clientes ligados a esa carpeta.
 */
export async function GET(request: NextRequest) {
  if (!usuarioActivo(request)) return NextResponse.json({ error: "Inicia sesión en el CRM" }, { status: 401 })
  const clienteId = request.nextUrl.searchParams.get("cliente")
  const carpetaId = request.nextUrl.searchParams.get("carpeta")
  try {
    const db = supabaseServidor()
    if (carpetaId) {
      const { data, error } = await db.from("cliente_carpetas_drive")
        .select("cliente_id, clientes(nombre)").eq("carpeta_id", carpetaId).eq("estado", "confirmado")
      if (error) throw error
      return NextResponse.json({ clientes: (data || []).map((fila: any) => ({ id: fila.cliente_id, nombre: fila.clientes?.nombre })) })
    }
    if (!clienteId) return NextResponse.json({ error: "Falta el cliente" }, { status: 400 })
    const { count } = await db.from("cliente_carpetas_drive").select("*", { count: "exact", head: true }).eq("cliente_id", clienteId)
    if (!count) await sugerirParaCliente(db, clienteId)
    return NextResponse.json({ ligas: await ligasDeCliente(db, clienteId) })
  } catch (error: any) {
    console.error("Carpetas del cliente:", error)
    return NextResponse.json({ error: error?.message || "No disponible" }, { status: 503 })
  }
}

const Cambio = z.union([
  z.object({ cliente: z.string().uuid(), carpeta: z.string().min(5).max(100), estado: z.enum(["confirmado", "descartado"]) }),
  z.object({ cliente: z.string().uuid(), crearCarpeta: z.literal(true) }),
])

/** Confirmar, descartar o ligar a mano una carpeta; o crear la carpeta del cliente en "AAAAA VIGENTES". */
export async function POST(request: NextRequest) {
  const usuario = usuarioActivo(request)
  if (!usuario) return NextResponse.json({ error: "Inicia sesión en el CRM" }, { status: 401 })
  const cambio = Cambio.safeParse(await request.json().catch(() => null))
  if (!cambio.success) return NextResponse.json({ error: "Petición inválida" }, { status: 400 })
  try {
    const db = supabaseServidor()
    let carpetaId: string
    if ("crearCarpeta" in cambio.data) {
      const { data: cliente } = await db.from("clientes").select("nombre").eq("id", cambio.data.cliente).maybeSingle()
      if (!cliente) return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 })
      const { padreId } = await carpetasDeClientes(db)
      const carpeta = await crearCarpeta(cliente.nombre.trim().toUpperCase(), padreId, `Creada desde Conducto CRM por ${usuario.nombre}`)
      await indexarArchivo(db, carpeta)
      olvidarCarpetasDeClientes()
      carpetaId = carpeta.id
    } else {
      const { data: carpeta } = await db.from("drive_archivos").select("id").eq("id", cambio.data.carpeta).eq("es_carpeta", true).maybeSingle()
      if (!carpeta) return NextResponse.json({ error: "Esa carpeta no existe en Conducto Archivos" }, { status: 404 })
      carpetaId = carpeta.id
    }
    const estado = "estado" in cambio.data ? cambio.data.estado : "confirmado"
    const { data: previa } = await db.from("cliente_carpetas_drive").select("origen").eq("cliente_id", cambio.data.cliente).eq("carpeta_id", carpetaId).maybeSingle()
    const { error } = await db.from("cliente_carpetas_drive").upsert({
      cliente_id: cambio.data.cliente,
      carpeta_id: carpetaId,
      estado,
      origen: previa?.origen || "manual",
      actualizado_por: usuario.email,
      actualizado_en: new Date().toISOString(),
    }, { onConflict: "cliente_id,carpeta_id" })
    if (error) throw error
    return NextResponse.json({ ligas: await ligasDeCliente(db, cambio.data.cliente) })
  } catch (error: any) {
    console.error("Ligar carpeta:", error)
    return NextResponse.json({ error: error?.message || "No se pudo guardar" }, { status: 503 })
  }
}
