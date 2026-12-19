import test from 'node:test'
import assert from 'node:assert/strict'
import { calcularMontoMxnUdis, calcularPrimaTotalPlazo, calcularVigenciasPoliza, completarImportesComprometidos, diasGraciaObservados, estadoCobranzaRecibo, generarRecibos, resumirCobranza, type PeriodicidadPago, type ReciboExistente } from '../lib/payment-schedule'

const expectedCounts: Record<PeriodicidadPago, number> = {
  anual: 1,
  semestral: 2,
  trimestral: 4,
  mensual: 12,
}

for (const [periodicidad, expected] of Object.entries(expectedCounts) as Array<[PeriodicidadPago, number]>) {
  test(`genera recibos para periodicidad ${periodicidad}`, () => {
    const recibos = generarRecibos({
      primaTotal: 12_000,
      vigenciaInicio: '2026-01-15',
      vigenciaFin: '2027-01-15',
      periodicidad,
    })
    assert.equal(recibos.length, expected)
    assert.equal(recibos.reduce((sum, recibo) => sum + recibo.monto, 0), 12_000)
    assert.equal(recibos[0].fechaEmision, '2026-01-15')
    assert.equal(recibos[0].fechaLimite, '2026-02-14')
  })
}

test('la cobranza semestral de flotilla no se fragmenta por meses', () => {
  const recibos = generarRecibos({
    primaTotal: 60_000,
    vigenciaInicio: '2026-02-01',
    vigenciaFin: '2027-02-01',
    periodicidad: 'semestral',
  })
  assert.deepEqual(recibos.map(recibo => recibo.fechaEmision), ['2026-02-01', '2026-08-01'])
  assert.deepEqual(recibos.map(recibo => recibo.monto), [30_000, 30_000])
})

test('al cambiar periodicidad conserva los recibos pagados y recalcula sólo el saldo', () => {
  const pagado: ReciboExistente = {
    id: 'historico-1',
    monto: 3_000,
    numeroRecibo: 1,
    totalRecibos: 4,
    fechaEmision: '2026-01-01',
    fechaLimite: '2026-01-31',
    fechaPago: '2026-01-20',
    estatus: 'pagado',
  }
  const copia = structuredClone(pagado)
  const futuros = generarRecibos({
    primaTotal: 12_000,
    vigenciaInicio: '2026-01-01',
    vigenciaFin: '2027-01-01',
    periodicidad: 'semestral',
    recibosPagados: [pagado],
  })
  assert.deepEqual(pagado, copia)
  // El trimestre pagado cubre hasta abril; los 9 meses restantes se cobran semestralmente.
  assert.deepEqual(futuros.map(recibo => recibo.fechaEmision), ['2026-04-01', '2026-10-01'])
  assert.deepEqual(futuros.map(recibo => recibo.numeroRecibo), [2, 3])
  assert.deepEqual(futuros.map(recibo => recibo.monto), [6_000, 3_000])
})

test('en Vida, al cambiar de anual a mensual sólo los años restantes pasan a mensual', () => {
  const pagados: ReciboExistente[] = [2023, 2024, 2025].map((anio, index) => ({
    id: `anual-${index + 1}`,
    monto: 3_211.66,
    numeroRecibo: index + 1,
    totalRecibos: 10,
    fechaEmision: `${anio}-03-29`,
    fechaLimite: `${anio}-04-28`,
    estatus: 'pagado' as const,
  }))
  const copia = structuredClone(pagados)
  const recibos = generarRecibos({
    primaTotal: 32_116.6,
    primaAnual: 3_211.66,
    vigenciaInicio: '2023-03-29',
    vigenciaFin: '2033-03-29',
    periodicidad: 'mensual',
    primerRecibo: 267.64,
    recibosPagados: pagados,
  })
  assert.deepEqual(pagados, copia)
  // 7 años restantes × 12 meses, a partir de que termina el último año pagado.
  assert.equal(recibos.length, 84)
  assert.equal(recibos[0].numeroRecibo, 4)
  assert.equal(recibos[0].totalRecibos, 87)
  assert.equal(recibos[0].fechaEmision, '2026-03-29')
  assert.equal(recibos[0].anualidad, 4)
  assert.equal(recibos[83].fechaEmision, '2033-02-28')
  assert.equal(recibos[0].monto, 267.64)
  // Cada año restante suma exactamente su prima anual.
  for (let anualidad = 4; anualidad <= 10; anualidad++) {
    const delAnio = recibos.filter(recibo => recibo.anualidad === anualidad)
    assert.equal(delAnio.length, 12)
    assert.equal(Math.round(delAnio.reduce((sum, recibo) => sum + recibo.monto, 0) * 100) / 100, 3_211.66)
  }
})

test('al editar la prima, los pagados quedan como evidencia y el saldo se reparte entre los pendientes', () => {
  const pagados: ReciboExistente[] = [1, 2, 3].map(numero => ({
    id: `pagado-${numero}`,
    monto: 1_000,
    numeroRecibo: numero,
    totalRecibos: 12,
    fechaEmision: `2026-0${numero}-01`,
    fechaLimite: `2026-0${numero}-28`,
    estatus: 'pagado' as const,
  }))
  const copia = structuredClone(pagados)
  const pendientes = generarRecibos({
    primaTotal: 13_200,
    vigenciaInicio: '2026-01-01',
    vigenciaFin: '2027-01-01',
    periodicidad: 'mensual',
    recibosPagados: pagados,
  })
  assert.deepEqual(pagados, copia)
  assert.equal(pendientes.length, 9)
  assert.deepEqual(pendientes.map(recibo => recibo.numeroRecibo), [4, 5, 6, 7, 8, 9, 10, 11, 12])
  // Saldo 10,200 entre 9 recibos: ninguno carga sólo con la diferencia.
  assert.ok(pendientes.every(recibo => Math.abs(recibo.monto - 10_200 / 9) < 0.05))
  assert.equal(Math.round(pendientes.reduce((sum, recibo) => sum + recibo.monto, 0) * 100) / 100, 10_200)
})

test('rechaza un primer recibo mayor que la prima total', () => {
  assert.throws(() => generarRecibos({
    primaTotal: 1_000,
    vigenciaInicio: '2026-05-01',
    vigenciaFin: '2027-05-01',
    periodicidad: 'semestral',
    primerRecibo: 1_001,
  }))
})

test('el plazo central de pago es de 30 días y determina el vencimiento', () => {
  const [recibo] = generarRecibos({
    primaTotal: 1_000,
    vigenciaInicio: '2026-05-01',
    vigenciaFin: '2027-05-01',
    periodicidad: 'anual',
  })
  assert.equal(recibo.fechaLimite, '2026-05-31')
  assert.equal(estadoCobranzaRecibo(recibo, '2026-05-24'), 'proximo_vencer')
  assert.equal(estadoCobranzaRecibo(recibo, '2026-06-01'), 'vencido')
})

test('calcula por separado las vigencias anual, de pago y del producto', () => {
  assert.deepEqual(calcularVigenciasPoliza('2026-02-28', 10, 20), {
    vigenciaAnualFin: '2027-02-28',
    vigenciaPagoFin: '2036-02-28',
    vigenciaProductoFin: '2046-02-28',
  })
  assert.throws(() => calcularVigenciasPoliza('2026-01-01', 20, 10))
})

test('una póliza de vida genera recibos durante todo el plazo de pago por anualidad', () => {
  const primaTotal = calcularPrimaTotalPlazo(12_000, 3)
  const recibos = generarRecibos({
    primaTotal,
    vigenciaInicio: '2026-01-15',
    vigenciaFin: '2029-01-15',
    periodicidad: 'semestral',
  })
  assert.equal(primaTotal, 36_000)
  assert.equal(recibos.length, 6)
  assert.deepEqual(recibos.map(recibo => recibo.anualidad), [1, 1, 2, 2, 3, 3])
  assert.deepEqual(recibos.map(recibo => recibo.monto), [6_000, 6_000, 6_000, 6_000, 6_000, 6_000])
})

test('en Vida, los recibos subsecuentes salen de prima anual menos primer recibo', () => {
  const recibos = generarRecibos({
    primaTotal: 24_000,
    primaAnual: 12_000,
    vigenciaInicio: '2026-01-15',
    vigenciaFin: '2028-01-15',
    periodicidad: 'trimestral',
    primerRecibo: 4_500,
  })
  assert.deepEqual(recibos.map(recibo => recibo.monto), [4_500, 2_500, 2_500, 2_500, 4_500, 2_500, 2_500, 2_500])
  assert.deepEqual(recibos.map(recibo => recibo.anualidad), [1, 1, 1, 1, 2, 2, 2, 2])
})

test('convierte manualmente un recibo UDIS a MXN con precisión monetaria', () => {
  assert.equal(calcularMontoMxnUdis(1_250.5, 8.547321), 10_688.42)
  assert.throws(() => calcularMontoMxnUdis(1_250.5, 0))
})

test('al anular un pago el recibo vuelve a formar parte del saldo pendiente', () => {
  const pagado: ReciboExistente = {
    id: 'pago-1',
    monto: 12_000,
    numeroRecibo: 1,
    totalRecibos: 1,
    fechaEmision: '2026-01-01',
    fechaLimite: '2026-01-31',
    fechaPago: '2026-01-15',
    estatus: 'pagado',
  }
  assert.equal(resumirCobranza([pagado], 12_000).estatus, 'pagada')
  const anulado = { ...pagado, estatus: 'pendiente' as const, fechaPago: undefined }
  const resumen = resumirCobranza([anulado], 12_000, '2026-01-20')
  assert.equal(resumen.estatus, 'pendiente')
  assert.equal(resumen.cobrado, 0)
  assert.equal(resumen.pendiente, 12_000)
})

test('un recibo pagado importado en $0 toma el primer recibo y el saldo va al siguiente', () => {
  const pagadoSinImporte: ReciboExistente = {
    id: 'importado-1',
    monto: 0,
    numeroRecibo: 1,
    totalRecibos: 2,
    fechaEmision: '2026-04-21',
    fechaLimite: '2026-05-06',
    fechaPago: '2026-05-12',
    estatus: 'pagado',
  }
  const entrada = {
    primaTotal: 33_252.42,
    vigenciaInicio: '2026-04-21',
    vigenciaFin: '2027-04-21',
    periodicidad: 'semestral' as const,
    primerRecibo: 17_000,
    recibosPagados: [pagadoSinImporte],
    periodicidadPagados: 'semestral' as const,
  }
  assert.equal(completarImportesComprometidos(entrada)[0].monto, 17_000)
  const recibos = generarRecibos(entrada)
  assert.equal(recibos.length, 1)
  assert.equal(recibos[0].numeroRecibo, 2)
  assert.equal(recibos[0].monto, 16_252.42)
})

test('sin primer recibo, el pagado en $0 toma su parte proporcional', () => {
  const recibos = generarRecibos({
    primaTotal: 20_000,
    vigenciaInicio: '2026-01-01',
    vigenciaFin: '2027-01-01',
    periodicidad: 'semestral',
    recibosPagados: [{ id: 'p1', monto: 0, numeroRecibo: 1, totalRecibos: 2, fechaEmision: '2026-01-01', fechaLimite: '2026-01-31', estatus: 'pagado' }],
  })
  assert.deepEqual(recibos.map(recibo => recibo.monto), [10_000])
})

test('días de gracia observados: respeta la práctica de la póliza', () => {
  const recibo = (numeroRecibo: number, fechaEmision: string, fechaLimite: string, estatus: ReciboExistente['estatus'] = 'pagado') =>
    ({ numeroRecibo, fechaEmision, fechaLimite, estatus })
  // Caso 96695U04: primer recibo con 30 días; cargo mensual que vence el mismo día 10.
  assert.deepEqual(diasGraciaObservados([
    recibo(1, '2026-05-25', '2026-06-24'),
    recibo(2, '2026-06-10', '2026-07-10'),
    recibo(3, '2026-08-10', '2026-08-10'),
    recibo(4, '2026-09-10', '2026-09-10'),
    recibo(5, '2026-10-10', '2026-10-10'),
    recibo(6, '2026-11-10', '2026-11-10', 'pendiente'),
    // Los cancelados no cuentan: pueden venir de una regeneración equivocada.
    recibo(6, '2026-11-10', '2026-12-10', 'cancelado'),
    recibo(7, '2026-12-10', '2027-01-09', 'cancelado'),
  ]), { primerRecibo: 30, subsecuentes: 0 })
  assert.deepEqual(diasGraciaObservados([]), { primerRecibo: undefined, subsecuentes: undefined })
})

test('importes estimados de recibos importados se recalculan si cambia la prima o el primer recibo', () => {
  // Caso 8201004028: recibos 1 y 2 importados sin importe, autocompletados con una prima previa de $47,607.68.
  const pagado = (id: string, numeroRecibo: number, fechaEmision: string): ReciboExistente => ({
    id, monto: 11_901.92, numeroRecibo, totalRecibos: 4, fechaEmision, fechaLimite: fechaEmision, estatus: 'pagado', importeEstimado: true,
  })
  const entrada = {
    primaTotal: 276_074.2,
    primerRecibo: 69_923.35,
    vigenciaInicio: '2026-05-22',
    vigenciaFin: '2027-05-22',
    periodicidad: 'trimestral' as const,
    recibosPagados: [pagado('r1', 1, '2026-05-22'), pagado('r2', 2, '2026-08-22')],
  }
  assert.deepEqual(completarImportesComprometidos(entrada).map(recibo => recibo.monto), [69_923.35, 68_716.95])
  assert.deepEqual(generarRecibos(entrada).map(recibo => recibo.monto), [68_716.95, 68_716.95])

  // Un importe capturado de verdad (sin marca) no se toca.
  const capturado = { ...entrada, recibosPagados: entrada.recibosPagados.map(recibo => ({ ...recibo, importeEstimado: false })) }
  assert.deepEqual(completarImportesComprometidos(capturado).map(recibo => recibo.monto), [11_901.92, 11_901.92])
})

test('si lo pagado equivale a otra periodicidad, la cobertura se toma del importe (póliza 44549-10)', () => {
  // Capturada trimestral (recibo 1 de 4), pero el cliente pagó medio año: es semestral.
  const pagado: ReciboExistente = {
    id: 'r1',
    monto: 18_067.88,
    numeroRecibo: 1,
    totalRecibos: 4,
    fechaEmision: '2026-07-31',
    fechaLimite: '2026-08-30',
    estatus: 'pagado',
  }
  const base = { primaTotal: 36_135.76, vigenciaInicio: '2026-07-31', vigenciaFin: '2027-07-31', recibosPagados: [pagado], periodicidadPagados: 'trimestral' as const }

  const semestral = generarRecibos({ ...base, periodicidad: 'semestral' })
  assert.deepEqual(semestral.map(recibo => [recibo.numeroRecibo, recibo.totalRecibos, recibo.fechaEmision, recibo.monto]), [[2, 2, '2027-01-31', 18_067.88]])

  const mensual = generarRecibos({ ...base, periodicidad: 'mensual' })
  assert.equal(mensual[0].totalRecibos, 7)
  assert.equal(mensual[0].fechaEmision, '2027-01-31')
})

test('un primer recibo con importe propio no cambia la cobertura del calendario', () => {
  const pagado: ReciboExistente = { id: 'r1', monto: 2_000, numeroRecibo: 1, totalRecibos: 4, fechaEmision: '2026-01-01', fechaLimite: '2026-01-31', estatus: 'pagado' }
  const futuros = generarRecibos({ primaTotal: 6_000, vigenciaInicio: '2026-01-01', vigenciaFin: '2027-01-01', periodicidad: 'semestral', primerRecibo: 2_000, recibosPagados: [pagado] })
  assert.equal(futuros[0].fechaEmision, '2026-04-01')
})
