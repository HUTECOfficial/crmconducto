import { createHash, createHmac, timingSafeEqual } from 'crypto'

/** Firma y verificación del token de la cookie de sesión (ver sesion-servidor.ts). */

export const COOKIE_SESION = 'crm_sesion'
export const DURACION_MS = 8 * 60 * 60 * 1000 // igual que session-manager

function llave(): Buffer {
  // SESION_SECRET si existe; si no, se deriva de la llave de servicio (ya está en Vercel y nunca sale del servidor).
  const base = process.env.SESION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base) throw new Error('Falta SUPABASE_SERVICE_ROLE_KEY en el servidor')
  return createHash('sha256').update(`conducto-crm-sesion:${base}`).digest()
}

const firmar = (contenido: string) => createHmac('sha256', llave()).update(contenido).digest('base64url')

export function crearTokenSesion(email: string, ahora = Date.now()): string {
  const contenido = Buffer.from(JSON.stringify({ e: email.toLowerCase(), x: ahora + DURACION_MS })).toString('base64url')
  return `${contenido}.${firmar(contenido)}`
}

/** El correo de un token válido y vigente, o null. */
export function emailDeToken(token: string | undefined, ahora = Date.now()): string | null {
  if (!token) return null
  const [contenido, firma] = token.split('.')
  if (!contenido || !firma) return null
  const esperada = Buffer.from(firmar(contenido))
  const recibida = Buffer.from(firma)
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) return null
  try {
    const datos = JSON.parse(Buffer.from(contenido, 'base64url').toString('utf8'))
    return typeof datos.e === 'string' && typeof datos.x === 'number' && datos.x > ahora ? datos.e : null
  } catch {
    return null
  }
}
