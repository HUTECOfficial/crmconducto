import type { SupabaseClient } from '@supabase/supabase-js'
import { COLUMNAS_INDICE, type ArchivoIndice } from './drive-indice'

/**
 * Liga clientes del CRM con su carpeta en Drive (tabla cliente_carpetas_drive, ver supabase-drive.sql).
 * Las carpetas de clientes viven en "Seguros / AAAAA VIGENTES / <NOMBRE DEL CLIENTE>".
 * Nombre idéntico = se liga solo; parecido o por número de póliza = sugerencia que alguien confirma.
 */

export const RUTA_CLIENTES = 'Seguros / AAAAA VIGENTES'

export type EstadoLiga = 'confirmado' | 'sugerido' | 'descartado'
export type OrigenLiga = 'nombre' | 'palabras' | 'poliza' | 'manual'

export interface Sugerencia {
  carpeta_id: string
  estado: EstadoLiga
  origen: OrigenLiga
  detalle: string | null
}

const SOCIEDADES = /\b(S\.?\s?A\.?\s?P\.?\s?I\.?|S\.?\s?A\.?|S\.?\s?C\.?|S\.?\s?DE\s?R\.?\s?L\.?|DE\s?C\.?\s?V\.?|SAPI|SOFOM|ENR)(?=\s|$)/g

/** Mayúsculas, sin acentos, sin "SA DE CV" ni signos. "¥" aparece en lugar de "Ñ" en datos importados. */
export function normalizarNombre(texto: string): string {
  return texto
    .replace(/¥/g, 'N')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[.,'"`´]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(SOCIEDADES, ' ')
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const palabras = (texto: string) => new Set(normalizarNombre(texto).split(' ').filter(palabra => palabra.length > 1))
const sinEspacios = (texto: string) => normalizarNombre(texto).replace(/ /g, '')

/**
 * Qué tan bien empata el nombre del cliente con el de una carpeta: idéntico ("nombre"),
 * mismas palabras en otro orden o con apellidos de más/de menos ("palabras"), o nada.
 */
export function coincidenciaNombre(cliente: string, carpeta: string): 'nombre' | 'palabras' | null {
  const a = normalizarNombre(cliente)
  const b = normalizarNombre(carpeta)
  if (!a || !b) return null
  if (a === b) return 'nombre'
  const pa = palabras(cliente)
  const pb = palabras(carpeta)
  const contenido = (chico: Set<string>, grande: Set<string>) => chico.size >= 2 && Array.from(chico).every(palabra => grande.has(palabra))
  if (contenido(pa, pb) || contenido(pb, pa)) return 'palabras'
  // Nombres cortados a 25 caracteres al importarlos ("VICTOR ALFREDO LOPEZGUILL").
  const sa = sinEspacios(cliente)
  if (cliente.trim().length >= 20 && sa.length >= 15 && sinEspacios(carpeta).startsWith(sa)) return 'palabras'
  return null
}

/** Número de póliza comparable: sin "(VIG 2025)", espacios ni guiones. Muy cortos no sirven. */
export function numeroComparable(numeroPoliza: string): string | null {
  const limpio = sinEspacios(numeroPoliza.split('(')[0])
  return limpio.length >= 6 ? limpio : null
}

/** "Seguros / AAAAA VIGENTES / KOPPERT / POLIZA GNP" → "KOPPERT" (la carpeta del cliente). */
export function carpetaClienteDeRuta(ruta: string, nombre: string): string | null {
  const partes = [...ruta.split(' / '), nombre]
  const base = RUTA_CLIENTES.split(' / ')
  if (partes.length <= base.length || base.some((parte, i) => partes[i] !== parte)) return null
  return partes[base.length]
}

/**
 * Sugerencias para un cliente. `vigentes` son las carpetas de clientes; `conPoliza`, carpetas o
 * archivos en cualquier parte cuyo nombre podría traer alguno de sus números de póliza.
 */
export function calcularSugerencias(
  cliente: { nombre: string; numerosPoliza: string[] },
  vigentes: Array<{ id: string; nombre: string }>,
  conPoliza: Array<{ nombre: string; ruta: string }>,
): Sugerencia[] {
  const resultado = new Map<string, Sugerencia>()
  const idPorNombre = new Map(vigentes.map(carpeta => [carpeta.nombre, carpeta.id]))

  const identicas = vigentes.filter(carpeta => coincidenciaNombre(cliente.nombre, carpeta.nombre) === 'nombre')
  for (const carpeta of identicas) {
    // Si hay dos carpetas con el mismo nombre, que alguien escoja.
    resultado.set(carpeta.id, { carpeta_id: carpeta.id, estado: identicas.length === 1 ? 'confirmado' : 'sugerido', origen: 'nombre', detalle: null })
  }
  if (!identicas.length) {
    const parecidas = vigentes.filter(carpeta => coincidenciaNombre(cliente.nombre, carpeta.nombre) === 'palabras')
    // Muchas parecidas = nombre demasiado común para sugerir algo útil.
    if (parecidas.length <= 3) {
      for (const carpeta of parecidas) resultado.set(carpeta.id, { carpeta_id: carpeta.id, estado: 'sugerido', origen: 'palabras', detalle: carpeta.nombre })
    }
  }

  const numeros = cliente.numerosPoliza.map(numeroComparable).filter((numero): numero is string => !!numero)
  for (const elemento of conPoliza) {
    const compacto = sinEspacios(elemento.nombre)
    const numero = numeros.find(n => compacto.includes(n))
    if (!numero) continue
    const nombreCarpeta = carpetaClienteDeRuta(elemento.ruta, elemento.nombre)
    const id = nombreCarpeta ? idPorNombre.get(nombreCarpeta) : undefined
    if (!id || resultado.has(id)) continue
    resultado.set(id, { carpeta_id: id, estado: 'sugerido', origen: 'poliza', detalle: `póliza ${numero}` })
  }
  return Array.from(resultado.values())
}

let vigentesEnCache: { carpetas: Array<{ id: string; nombre: string }>; padreId: string; vence: number } | null = null

/** Las carpetas de clientes (≈1,300) y el id de "AAAAA VIGENTES". Se guardan 10 minutos. */
export async function carpetasDeClientes(db: SupabaseClient) {
  if (vigentesEnCache && vigentesEnCache.vence > Date.now()) return vigentesEnCache
  const partes = RUTA_CLIENTES.split(' / ')
  const { data: padre, error } = await db.from('drive_archivos').select('id')
    .eq('es_carpeta', true).eq('nombre', partes[partes.length - 1]).eq('ruta', partes.slice(0, -1).join(' / ')).maybeSingle()
  if (error) throw error
  if (!padre) throw new Error(`No encontré la carpeta "${RUTA_CLIENTES}" en Drive`)
  const carpetas: Array<{ id: string; nombre: string }> = []
  for (let desde = 0; ; desde += 1000) {
    const { data, error: errorHijos } = await db.from('drive_archivos').select('id, nombre')
      .eq('padre_id', padre.id).eq('es_carpeta', true).order('nombre').range(desde, desde + 999)
    if (errorHijos) throw errorHijos
    carpetas.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  vigentesEnCache = { carpetas, padreId: padre.id, vence: Date.now() + 10 * 60_000 }
  return vigentesEnCache
}

export function olvidarCarpetasDeClientes() {
  vigentesEnCache = null
}

/** Calcula y guarda sugerencias para un cliente sin tocar lo que alguien ya confirmó o descartó. */
export async function sugerirParaCliente(db: SupabaseClient, clienteId: string) {
  const [{ data: cliente, error }, { data: polizas }] = await Promise.all([
    db.from('clientes').select('nombre').eq('id', clienteId).maybeSingle(),
    db.from('polizas').select('numero_poliza').eq('cliente_id', clienteId),
  ])
  if (error) throw error
  if (!cliente) return
  const { carpetas } = await carpetasDeClientes(db)
  const numeros = Array.from(new Set((polizas || []).map(p => numeroComparable(p.numero_poliza)).filter((n): n is string => !!n))).slice(0, 15)
  const conPoliza = (await Promise.all(numeros.map(numero =>
    db.rpc('drive_buscar', { terminos: [numero.toLowerCase()], limite: 5 }).select('nombre, ruta').then(r => r.data || []),
  ))).flat() as Array<{ nombre: string; ruta: string }>
  const sugerencias = calcularSugerencias({ nombre: cliente.nombre, numerosPoliza: numeros }, carpetas, conPoliza)
  if (!sugerencias.length) return
  const { error: errorGuardar } = await db.from('cliente_carpetas_drive')
    .upsert(sugerencias.map(s => ({ ...s, cliente_id: clienteId, actualizado_por: 'automático' })), { onConflict: 'cliente_id,carpeta_id', ignoreDuplicates: true })
  if (errorGuardar) throw errorGuardar
}

export interface LigaCarpeta extends Sugerencia {
  carpeta: ArchivoIndice | null
}

export async function ligasDeCliente(db: SupabaseClient, clienteId: string): Promise<LigaCarpeta[]> {
  const { data, error } = await db.from('cliente_carpetas_drive')
    .select('carpeta_id, estado, origen, detalle').eq('cliente_id', clienteId).neq('estado', 'descartado')
  if (error) throw error
  if (!data?.length) return []
  const { data: carpetas, error: errorCarpetas } = await db.from('drive_archivos').select(COLUMNAS_INDICE).in('id', data.map(liga => liga.carpeta_id))
  if (errorCarpetas) throw errorCarpetas
  const porId = new Map((carpetas as ArchivoIndice[]).map(carpeta => [carpeta.id, carpeta]))
  return (data as Sugerencia[])
    .map(liga => ({ ...liga, carpeta: porId.get(liga.carpeta_id) || null }))
    // Una carpeta borrada en Drive deja de mostrarse.
    .filter(liga => liga.carpeta)
    .sort((a, b) => (a.estado === b.estado ? 0 : a.estado === 'confirmado' ? -1 : 1))
}
