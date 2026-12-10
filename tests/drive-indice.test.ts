import test from 'node:test'
import assert from 'node:assert/strict'
import { filaDesdeArchivo } from '../lib/drive-indice'

const DRIVE = '0APEw8-LiFUtZUk9PVA'

test('lo que está en la raíz de la unidad queda sin carpeta padre', () => {
  const fila = filaDesdeArchivo({ id: 'a', name: 'ROCIO', mimeType: 'application/vnd.google-apps.folder', parents: [DRIVE] }, DRIVE)
  assert.equal(fila.padre_id, null)
  assert.equal(fila.es_carpeta, true)
})

test('un archivo conserva su carpeta, tamaño y quién lo modificó', () => {
  const fila = filaDesdeArchivo({
    id: 'b', name: 'Póliza 92437I09.pdf', mimeType: 'application/pdf', parents: ['carpeta-1'],
    size: '20480', modifiedTime: '2026-11-09T10:00:00Z', lastModifyingUser: { displayName: 'Ventas Conducto' },
  }, DRIVE)
  assert.equal(fila.padre_id, 'carpeta-1')
  assert.equal(fila.es_carpeta, false)
  assert.equal(fila.tamano, 20480)
  assert.equal(fila.modificado_por, 'Ventas Conducto')
})
