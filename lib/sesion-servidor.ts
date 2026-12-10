import 'server-only'
import type { NextRequest, NextResponse } from 'next/server'
import { usuarios, type Usuario } from '@/data/usuarios'
import { COOKIE_SESION, DURACION_MS, crearTokenSesion, emailDeToken } from './sesion-token'

/**
 * Sesión que el servidor puede comprobar: cookie httpOnly firmada con HMAC al iniciar sesión
 * (contraseña o Face ID, ambos verificados en el servidor). A diferencia del encabezado
 * x-crm-usuario, nadie puede fabricarla sin la llave del servidor.
 */

const usuarioActivo = (email: string | null) =>
  email ? usuarios.find(u => u.email.toLowerCase() === email && u.activo) || null : null

/** Usuario de la cookie de sesión, sólo si sigue activo. */
export function usuarioDeSesion(request: NextRequest): Usuario | null {
  return usuarioActivo(emailDeToken(request.cookies.get(COOKIE_SESION)?.value))
}

export const MENSAJE_SIN_SESION = 'Tu sesión necesita renovarse: cierra sesión y vuelve a entrar al CRM.'

export function ponerCookieSesion(respuesta: NextResponse, email: string) {
  respuesta.cookies.set(COOKIE_SESION, crearTokenSesion(email), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: DURACION_MS / 1000,
  })
  return respuesta
}

export function quitarCookieSesion(respuesta: NextResponse) {
  respuesta.cookies.set(COOKIE_SESION, '', { httpOnly: true, path: '/', maxAge: 0 })
  return respuesta
}
