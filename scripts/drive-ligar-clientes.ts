/**
 * Liga de una vez a todos los clientes con su carpeta de Drive (Seguros / AAAAA VIGENTES).
 * Nombre idéntico → confirmado; parecido o por número de póliza → sugerido (se confirma en el CRM).
 * Nunca cambia lo que alguien ya confirmó o descartó.
 *
 *   node --env-file=.env.local --import tsx scripts/drive-ligar-clientes.ts            # sólo muestra
 *   node --env-file=.env.local --import tsx scripts/drive-ligar-clientes.ts --aplicar  # guarda
 */
import { createClient } from '@supabase/supabase-js'
import { RUTA_CLIENTES, calcularSugerencias, carpetasDeClientes, type Sugerencia } from '../lib/drive-clientes'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const llave = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !llave) {
  console.error('Faltan NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}
const db = createClient(url, llave, { auth: { persistSession: false, autoRefreshToken: false } })
const aplicar = process.argv.includes('--aplicar')

async function todas<T>(consulta: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: any }>): Promise<T[]> {
  const filas: T[] = []
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await consulta(desde, desde + 999)
    if (error) throw error
    filas.push(...(data || []))
    if (!data || data.length < 1000) return filas
  }
}

async function main() {
  const { carpetas: vigentes } = await carpetasDeClientes(db)
  // Todo lo que está dentro de las carpetas de clientes, por si el número de póliza viene en una subcarpeta.
  // Se recorren por id (índice idx_drive_carpetas_id): con offset, las páginas finales rebasan los 8 s de Supabase.
  const internas: Array<{ nombre: string; ruta: string }> = []
  for (let ultimo = ''; ;) {
    const { data, error } = await db.from('drive_archivos').select('id, nombre, ruta').eq('es_carpeta', true).gt('id', ultimo).order('id').limit(1000)
    if (error) throw error
    internas.push(...(data || []).filter(carpeta => carpeta.ruta.startsWith(`${RUTA_CLIENTES} / `)))
    if (!data || data.length < 1000) break
    ultimo = data[data.length - 1].id
  }
  const clientes = await todas<{ id: string; nombre: string }>((desde, hasta) => db.from('clientes').select('id, nombre').range(desde, hasta))
  const polizas = await todas<{ cliente_id: string; numero_poliza: string }>((desde, hasta) => db.from('polizas').select('cliente_id, numero_poliza').range(desde, hasta))
  const numerosPorCliente = new Map<string, string[]>()
  for (const poliza of polizas) numerosPorCliente.set(poliza.cliente_id, [...(numerosPorCliente.get(poliza.cliente_id) || []), poliza.numero_poliza])
  const nombrePorCarpeta = new Map(vigentes.map(carpeta => [carpeta.id, carpeta.nombre]))

  const filas: Array<Sugerencia & { cliente_id: string }> = []
  const conteo = { confirmado: 0, sugerido: 0, sinCarpeta: 0 }
  for (const cliente of clientes) {
    const sugerencias = calcularSugerencias({ nombre: cliente.nombre, numerosPoliza: numerosPorCliente.get(cliente.id) || [] }, vigentes, internas)
    if (!sugerencias.length) conteo.sinCarpeta++
    else if (sugerencias.some(s => s.estado === 'confirmado')) conteo.confirmado++
    else conteo.sugerido++
    filas.push(...sugerencias.map(s => ({ ...s, cliente_id: cliente.id })))
  }

  console.log(`${clientes.length} clientes · ${vigentes.length} carpetas de clientes en Drive`)
  console.log(`  ligados automáticamente (mismo nombre): ${conteo.confirmado}`)
  console.log(`  con sugerencia para confirmar:          ${conteo.sugerido}`)
  console.log(`  sin carpeta encontrada:                 ${conteo.sinCarpeta}`)
  console.log('\nEjemplos de sugerencias:')
  const nombreCliente = new Map(clientes.map(c => [c.id, c.nombre]))
  for (const fila of filas.filter(f => f.estado === 'sugerido').slice(0, 12)) {
    console.log(`  ${nombreCliente.get(fila.cliente_id)} → ${nombrePorCarpeta.get(fila.carpeta_id)} (${fila.detalle || fila.origen})`)
  }

  if (!aplicar) {
    console.log('\nNo se guardó nada. Corre con --aplicar para guardar.')
    return
  }
  for (let i = 0; i < filas.length; i += 500) {
    const { error } = await db.from('cliente_carpetas_drive')
      .upsert(filas.slice(i, i + 500).map(fila => ({ ...fila, actualizado_por: 'automático' })), { onConflict: 'cliente_id,carpeta_id', ignoreDuplicates: true })
    if (error) throw error
  }
  console.log(`\nGuardadas ${filas.length} ligas (las que ya existían no se tocaron).`)
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
