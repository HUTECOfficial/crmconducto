import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { usuarios } from "@/data/usuarios"
import { supabaseServidor } from "@/lib/supabase-servidor"
import { ponerCookieSesion, quitarCookieSesion, usuarioDeSesion } from "@/lib/sesion-servidor"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const Ingreso = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) })

/** Inicia sesión: verifica la contraseña en el servidor y entrega la cookie de sesión firmada. */
export async function POST(request: NextRequest) {
  const datos = Ingreso.safeParse(await request.json().catch(() => null))
  if (!datos.success) return NextResponse.json({ error: "Credenciales inválidas" }, { status: 400 })
  const correo = datos.data.email.trim().toLowerCase()
  const usuario = usuarios.find(u => u.email.toLowerCase() === correo && u.activo)
  if (!usuario) return NextResponse.json({ error: "Credenciales inválidas" }, { status: 401 })

  const { data, error } = await supabaseServidor().rpc("verificar_contrasena", { p_email: correo, p_password: datos.data.password })
  if (error) {
    console.error("Sesión: verificar_contrasena", error.message)
    return NextResponse.json({ error: "No fue posible verificar la contraseña. Intenta de nuevo." }, { status: 503 })
  }
  if (data !== true) return NextResponse.json({ error: "Credenciales inválidas" }, { status: 401 })
  return ponerCookieSesion(NextResponse.json({ email: usuario.email }), usuario.email)
}

/** ¿La cookie de sesión sigue vigente? */
export async function GET(request: NextRequest) {
  const usuario = usuarioDeSesion(request)
  return usuario
    ? NextResponse.json({ email: usuario.email })
    : NextResponse.json({ error: "Sin sesión" }, { status: 401 })
}

export async function DELETE() {
  return quitarCookieSesion(NextResponse.json({ ok: true }))
}
