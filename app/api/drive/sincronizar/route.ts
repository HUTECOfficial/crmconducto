import { NextResponse, type NextRequest } from "next/server"
import { MENSAJE_SIN_SESION, usuarioDeSesion } from "@/lib/sesion-servidor"
import { supabaseServidor } from "@/lib/supabase-servidor"
import { sincronizarDrive } from "@/lib/drive-indice"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

/** La pantalla Archivos la llama al abrirse: trae los cambios de Drive si pasó más de un minuto. */
export async function POST(request: NextRequest) {
  if (!usuarioDeSesion(request)) {
    return NextResponse.json({ error: MENSAJE_SIN_SESION }, { status: 401 })
  }
  return sincronizar(60_000)
}

/** Cron de Vercel (vercel.json), por si nadie abre la pantalla en todo el día. */
export async function GET(request: NextRequest) {
  const secreto = process.env.CRON_SECRET
  if (!secreto || request.headers.get("authorization") !== `Bearer ${secreto}`) {
    return NextResponse.json({ error: "no autorizado" }, { status: 401 })
  }
  return sincronizar(0)
}

async function sincronizar(siPasaronMs: number) {
  try {
    return NextResponse.json(await sincronizarDrive(supabaseServidor(), { limiteMs: 45_000, siPasaronMs }))
  } catch (error: any) {
    console.error("Sincronizar Drive:", error)
    return NextResponse.json({ error: error?.message || "No se pudo sincronizar" }, { status: 503 })
  }
}
