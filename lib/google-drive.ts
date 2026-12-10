import { createSign } from 'crypto'

/**
 * Cliente mínimo de la API de Google Drive con una cuenta de servicio (sin dependencias).
 * La cuenta de servicio debe ser miembro (Lector) de la unidad compartida, o bien
 * GOOGLE_DRIVE_IMPERSONAR debe indicar un usuario del dominio con delegación de dominio.
 */

const API = 'https://www.googleapis.com/drive/v3'
const ALCANCE = 'https://www.googleapis.com/auth/drive.readonly'

export const CAMPOS_ARCHIVO = 'id,name,mimeType,parents,size,modifiedTime,lastModifyingUser(displayName),webViewLink,trashed'
export const MIME_CARPETA = 'application/vnd.google-apps.folder'

export interface ArchivoDrive {
  id: string
  name: string
  mimeType: string
  parents?: string[]
  size?: string
  modifiedTime?: string
  lastModifyingUser?: { displayName?: string }
  webViewLink?: string
  trashed?: boolean
}

interface CuentaServicio {
  client_email: string
  private_key: string
}

export function idUnidadDrive(): string {
  const id = process.env.GOOGLE_DRIVE_ID
  if (!id) throw new Error('Falta GOOGLE_DRIVE_ID en el servidor')
  return id
}

function cuentaServicio(): CuentaServicio {
  const crudo = process.env.GOOGLE_SERVICE_ACCOUNT_JSON
  if (!crudo) throw new Error('Falta GOOGLE_SERVICE_ACCOUNT_JSON en el servidor')
  // Se acepta el JSON tal cual o en base64 (más cómodo para pegarlo en Vercel).
  const texto = crudo.trim().startsWith('{') ? crudo : Buffer.from(crudo, 'base64').toString('utf8')
  const cuenta = JSON.parse(texto) as CuentaServicio
  return { client_email: cuenta.client_email, private_key: cuenta.private_key.replace(/\\n/g, '\n') }
}

const base64url = (valor: string | Buffer) => Buffer.from(valor).toString('base64url')

let tokenEnCache: { valor: string; vence: number } | null = null

async function tokenDeAcceso(): Promise<string> {
  if (tokenEnCache && tokenEnCache.vence > Date.now() + 60_000) return tokenEnCache.valor
  const cuenta = cuentaServicio()
  const ahora = Math.floor(Date.now() / 1000)
  const encabezado = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const afirmaciones = base64url(JSON.stringify({
    iss: cuenta.client_email,
    scope: ALCANCE,
    aud: 'https://oauth2.googleapis.com/token',
    iat: ahora,
    exp: ahora + 3600,
    ...(process.env.GOOGLE_DRIVE_IMPERSONAR ? { sub: process.env.GOOGLE_DRIVE_IMPERSONAR } : {}),
  }))
  const firma = createSign('RSA-SHA256').update(`${encabezado}.${afirmaciones}`).sign(cuenta.private_key).toString('base64url')

  const respuesta = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${encabezado}.${afirmaciones}.${firma}`,
    }),
  })
  const datos = await respuesta.json().catch(() => ({}))
  if (!respuesta.ok) throw new Error(`Google rechazó la cuenta de servicio: ${datos.error_description || datos.error || respuesta.status}`)
  tokenEnCache = { valor: datos.access_token, vence: Date.now() + datos.expires_in * 1000 }
  return tokenEnCache.valor
}

async function drive<T>(ruta: string, parametros: Record<string, string | number | boolean | undefined>): Promise<T> {
  const url = new URL(API + ruta)
  for (const [clave, valor] of Object.entries(parametros)) {
    if (valor !== undefined) url.searchParams.set(clave, String(valor))
  }
  // Google pide reintentar con espera creciente cuando se rebasa la cuota (403/429) o falla (5xx).
  for (let intento = 0; ; intento++) {
    const respuesta = await fetch(url, { headers: { Authorization: `Bearer ${await tokenDeAcceso()}` }, cache: 'no-store' })
    const datos = await respuesta.json().catch(() => ({}))
    if (respuesta.ok) return datos as T
    const porCuota = respuesta.status === 429 || (respuesta.status === 403 && /rate ?limit/i.test(datos.error?.message || ''))
    if ((porCuota || respuesta.status >= 500) && intento < 6) {
      await new Promise(resolver => setTimeout(resolver, 2 ** intento * 1000 + Math.random() * 1000))
      continue
    }
    throw new Error(`Drive ${respuesta.status}: ${datos.error?.message || 'error desconocido'}`)
  }
}

/** Una página (hasta 1000) del listado completo de la unidad compartida. */
export function listarPagina(pageToken?: string) {
  return drive<{ files: ArchivoDrive[]; nextPageToken?: string }>('/files', {
    corpora: 'drive',
    driveId: idUnidadDrive(),
    includeItemsFromAllDrives: true,
    supportsAllDrives: true,
    q: 'trashed = false',
    pageSize: 1000,
    fields: `nextPageToken,files(${CAMPOS_ARCHIVO})`,
    pageToken,
  })
}

export async function tokenInicialCambios(): Promise<string> {
  const datos = await drive<{ startPageToken: string }>('/changes/startPageToken', {
    driveId: idUnidadDrive(),
    supportsAllDrives: true,
  })
  return datos.startPageToken
}

export interface CambioDrive {
  fileId: string
  removed?: boolean
  file?: ArchivoDrive
}

/** Lo que cambió en la unidad desde `pageToken` (altas, ediciones, papelera y borrados). */
export function listarCambios(pageToken: string) {
  return drive<{ changes: CambioDrive[]; nextPageToken?: string; newStartPageToken?: string }>('/changes', {
    pageToken,
    driveId: idUnidadDrive(),
    includeItemsFromAllDrives: true,
    supportsAllDrives: true,
    includeRemoved: true,
    pageSize: 1000,
    fields: `nextPageToken,newStartPageToken,changes(fileId,removed,file(${CAMPOS_ARCHIVO}))`,
  })
}
