import test from 'node:test'
import assert from 'node:assert/strict'
import { calcularSugerencias, carpetaClienteDeRuta, coincidenciaNombre, normalizarNombre, numeroComparable } from '../lib/drive-clientes'

test('normaliza acentos, "SA DE CV" y la Ñ dañada de los datos importados', () => {
  assert.equal(normalizarNombre('Alap del Bajío, S.A. de C.V.'), 'ALAP DEL BAJIO')
  assert.equal(normalizarNombre('JAYRO HAZAEL VAZQUEZ MU¥OZ'), 'JAYRO HAZAEL VAZQUEZ MUNOZ')
  assert.equal(normalizarNombre('Alejandro Ramírez de León'), 'ALEJANDRO RAMIREZ DE LEON')
})

test('empata nombres idénticos, en otro orden o con apellidos de más', () => {
  assert.equal(coincidenciaNombre('ALEJANDRO GAYA ARROYO', 'Alejandro Gaya Arroyo'), 'nombre')
  assert.equal(coincidenciaNombre('GONZALEZ ARANDA JORGE', 'JORGE GONZALEZ ARANDA'), 'palabras')
  assert.equal(coincidenciaNombre('DIEGO PORTILLO VELA', 'DIEGO PORTILLO'), 'palabras')
  assert.equal(coincidenciaNombre('VICTOR ALFREDO LOPEZGUILL', 'VICTOR ALFREDO LOPEZ GUILLEN'), 'palabras')
  assert.equal(coincidenciaNombre('DIEGO PORTILLO VELA', 'MAURICIO PORTILLO MARQUEZ'), null)
  assert.equal(coincidenciaNombre('KOPPERT', 'KOPPERT MEXICO'), null)
})

test('números de póliza comparables', () => {
  assert.equal(numeroComparable('0925515H (VIG 2025)'), '0925515H')
  assert.equal(numeroComparable('556-5385'), '5565385')
  assert.equal(numeroComparable('1234'), null)
})

test('la carpeta del cliente sale de la ruta', () => {
  assert.equal(carpetaClienteDeRuta('Seguros / AAAAA VIGENTES / KOPPERT / POLIZA GNP', 'POLIZA FEB 714550936'), 'KOPPERT')
  assert.equal(carpetaClienteDeRuta('Seguros / AAAAA VIGENTES', 'KOPPERT'), 'KOPPERT')
  assert.equal(carpetaClienteDeRuta('ROCIO / GNP', 'POLIZA 714550936'), null)
})

test('nombre idéntico se liga solo; por póliza queda como sugerencia', () => {
  const vigentes = [{ id: 'k', nombre: 'KOPPERT' }, { id: 'a', nombre: 'ALEJANDRO GAYA ARROYO' }]
  assert.deepEqual(calcularSugerencias({ nombre: 'Alejandro Gaya Arroyo', numerosPoliza: [] }, vigentes, []), [
    { carpeta_id: 'a', estado: 'confirmado', origen: 'nombre', detalle: null },
  ])
  const porPoliza = calcularSugerencias(
    { nombre: 'KOPPERT DE MEXICO SA DE CV', numerosPoliza: ['714550936'] },
    vigentes,
    [{ nombre: 'POLIZA FEB 714550936', ruta: 'Seguros / AAAAA VIGENTES / KOPPERT / POLIZA GNP / 2026-2027' }],
  )
  assert.deepEqual(porPoliza, [{ carpeta_id: 'k', estado: 'sugerido', origen: 'poliza', detalle: 'póliza 714550936' }])
})
