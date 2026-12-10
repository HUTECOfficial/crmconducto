import test from 'node:test'
import assert from 'node:assert/strict'
import { crearTokenSesion, emailDeToken } from '../lib/sesion-token'

// La llave se lee en cada firma, así que basta con definirla antes de usarla.
process.env.SESION_SECRET = 'secreto-de-prueba'

test('un token recién creado devuelve su correo', () => {
  assert.equal(emailDeToken(crearTokenSesion('Admin@CRM.com')), 'admin@crm.com')
})

test('un token alterado o inventado no sirve', () => {
  const token = crearTokenSesion('dani@crm.com')
  const [, firma] = token.split('.')
  const otroContenido = Buffer.from(JSON.stringify({ e: 'admin@crm.com', x: Date.now() + 1e9 })).toString('base64url')
  assert.equal(emailDeToken(`${otroContenido}.${firma}`), null)
  assert.equal(emailDeToken('basura'), null)
  assert.equal(emailDeToken(undefined), null)
})

test('un token vencido no sirve', () => {
  const hace9Horas = Date.now() - 9 * 60 * 60 * 1000
  assert.equal(emailDeToken(crearTokenSesion('dani@crm.com', hace9Horas)), null)
})
