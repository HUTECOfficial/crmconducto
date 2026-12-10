/**
 * Indexa (o pone al día) la unidad compartida de Drive en Supabase desde tu computadora,
 * sin el límite de tiempo de Vercel. Útil para la primera carga de una unidad grande:
 *
 *   node --env-file=.env.local --import tsx scripts/drive-sync.ts
 */
import { createClient } from '@supabase/supabase-js'
import { sincronizarDrive } from '../lib/drive-indice'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const llave = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !llave) {
  console.error('Faltan NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}
const db = createClient(url, llave, { auth: { persistSession: false, autoRefreshToken: false } })

async function main() {
  let total = 0
  for (;;) {
    const resultado = await sincronizarDrive(db, { limiteMs: 10 * 60_000 })
    total += resultado.procesados
    console.log(`${resultado.estado} · ${total} archivos procesados`)
    if (resultado.estado === 'ocupado') {
      console.log('Otra sincronización está corriendo; intenta en unos minutos.')
      return
    }
    if (resultado.estado === 'listo') return
  }
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
