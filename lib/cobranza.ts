import { differenceInCalendarDays, todayDateOnly } from './date-only'
import { reciboPorCobrar, resumirCobranza, type ReciboExistente } from './payment-schedule'

/**
 * Semáforo de vencimiento de Cobranza → Pólizas pendientes.
 * - morado: hay un pago registrado pendiente de validar (sin importar los días)
 * - rojo: 0 a 5 días, o ya vencido
 * - naranja: 6 a 9 días
 * - amarillo: 10 a 15 días
 * - verde: 16 a 30 días
 * - sin_color: más de 30 días o sin saldo
 */
/**
 * Estatus de póliza que siguen vigentes y por lo tanto aparecen en Pólizas pendientes de pago.
 * Quedan fuera las canceladas, las renovadas y las marcadas como vencidas.
 */
export const ESTATUS_EN_COBRANZA = ['activa', 'vigente', 'gracia', 'por-renovar', 'rehabilitada', 'en-movimientos', 'espera-formato', 'rechazo-bancario'] as const
export type EstatusEnCobranza = (typeof ESTATUS_EN_COBRANZA)[number]

export const ETIQUETA_ESTATUS_COBRANZA: Record<EstatusEnCobranza, string> = {
  activa: 'Activas',
  vigente: 'Vigentes',
  gracia: 'En gracia',
  'por-renovar': 'Por renovar',
  rehabilitada: 'Rehabilitadas',
  'en-movimientos': 'En movimientos',
  'espera-formato': 'En espera de formato',
  'rechazo-bancario': 'Rechazo bancario',
}

export const polizaEnCobranza = (estatus: string): estatus is EstatusEnCobranza =>
  (ESTATUS_EN_COBRANZA as readonly string[]).includes(estatus)

export type NivelSemaforo ='morado' | 'rojo' | 'naranja' | 'amarillo' | 'verde' | 'sin_color'

export type EstadoCobranzaPoliza = 'pagada' | 'por_validar' | 'pendiente' | 'vencida'

export interface SituacionCobranzaPoliza<R extends ReciboExistente = ReciboExistente> {
  estado: EstadoCobranzaPoliza
  semaforo: NivelSemaforo
  /**
   * Recibo en curso: el primero (por número) que aún no está validado, ya sea por cobrar o
   * con un pago por validar. Mientras el recibo 1 espera validación no se avanza al 2.
   */
  reciboActual?: R
  fechaVencimiento?: string
  diasRestantes?: number
  total: number
  cobrado: number
  porValidar: number
  pendiente: number
  tieneRecibos: boolean
}

export function nivelSemaforo(diasRestantes: number | undefined, tienePagoPorValidar: boolean): NivelSemaforo {
  if (tienePagoPorValidar) return 'morado'
  if (diasRestantes === undefined) return 'sin_color'
  if (diasRestantes <= 5) return 'rojo'
  if (diasRestantes <= 9) return 'naranja'
  if (diasRestantes <= 15) return 'amarillo'
  if (diasRestantes <= 30) return 'verde'
  return 'sin_color'
}

interface DatosPolizaSinRecibos {
  primaTotal: number
  primaCobrada: number
  fechaVencimiento?: string
}

/**
 * Situación de cobranza calculada desde los recibos. Sólo las pólizas antiguas sin
 * recibos generados recurren a primaTotal - primaCobrada.
 */
export function situacionCobranzaPoliza<R extends ReciboExistente>(
  recibos: R[],
  poliza: DatosPolizaSinRecibos,
  hoy = todayDateOnly(),
): SituacionCobranzaPoliza<R> {
  const activos = recibos.filter(recibo => recibo.estatus !== 'cancelado')

  if (activos.length === 0) {
    const pendiente = Math.max(0, Math.round((poliza.primaTotal - poliza.primaCobrada) * 100) / 100)
    const diasRestantes = pendiente > 0 && poliza.fechaVencimiento ? differenceInCalendarDays(poliza.fechaVencimiento, hoy) : undefined
    return {
      estado: pendiente === 0 ? 'pagada' : diasRestantes !== undefined && diasRestantes < 0 ? 'vencida' : 'pendiente',
      semaforo: pendiente === 0 ? 'sin_color' : nivelSemaforo(diasRestantes, false),
      fechaVencimiento: pendiente > 0 ? poliza.fechaVencimiento : undefined,
      diasRestantes,
      total: poliza.primaTotal,
      cobrado: Math.min(poliza.primaCobrada, poliza.primaTotal),
      porValidar: 0,
      pendiente,
      tieneRecibos: false,
    }
  }

  const resumen = resumirCobranza(activos, poliza.primaTotal, hoy)
  const reciboActual = reciboEnCurso(activos)
  const diasRestantes = reciboActual ? differenceInCalendarDays(reciboActual.fechaLimite, hoy) : undefined
  // El estado sigue al recibo en curso: si su pago ya se registró y espera validación, la póliza
  // está "por validar" aunque haya recibos posteriores vencidos (no cae en Vencidas ni en Pendientes).
  const estado: EstadoCobranzaPoliza = reciboActual?.estatus === 'por_validar'
    ? 'por_validar'
    : resumen.estatus === 'sin_recibos' ? 'pendiente' : resumen.estatus

  return {
    estado,
    semaforo: estado === 'pagada' ? 'sin_color' : nivelSemaforo(diasRestantes, resumen.recibosPorValidar > 0),
    reciboActual,
    fechaVencimiento: reciboActual?.fechaLimite,
    diasRestantes,
    total: poliza.primaTotal,
    cobrado: resumen.cobrado,
    porValidar: resumen.porValidar,
    pendiente: resumen.pendiente,
    tieneRecibos: true,
  }
}

/** Primer recibo, por número, que todavía no está validado (por cobrar o por validar). */
export function reciboEnCurso<R extends ReciboExistente>(recibos: R[]): R | undefined {
  return recibos
    .filter(recibo => reciboPorCobrar(recibo) || recibo.estatus === 'por_validar')
    .sort((left, right) => left.numeroRecibo - right.numeroRecibo || left.fechaLimite.localeCompare(right.fechaLimite))[0]
}

/** Orden de atención: lo más próximo a vencer (o más vencido) primero; lo pagado al final. */
export function compararPorVencimiento(left: SituacionCobranzaPoliza, right: SituacionCobranzaPoliza): number {
  if (!left.fechaVencimiento && !right.fechaVencimiento) return 0
  if (!left.fechaVencimiento) return 1
  if (!right.fechaVencimiento) return -1
  return left.fechaVencimiento.localeCompare(right.fechaVencimiento)
}
