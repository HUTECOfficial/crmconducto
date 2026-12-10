"use client"

import { createContext, useContext, useState, useEffect, type ReactNode } from "react"
import type { Usuario } from "@/data/usuarios"
import { usuarios, permisos } from "@/data/usuarios"
import { sessionManager, type Session } from "@/lib/security/session-manager"
import { auditLogger, AuditEventType } from "@/lib/security/audit-logger"
import { rateLimiter } from "@/lib/security/rate-limiter"
import { dataProtectionManager } from "@/lib/security/data-protection"
import { supabase, setUsuarioBitacora } from "@/lib/supabase"
import { registrarEnBitacora } from "@/lib/bitacora-registro"
import { ingresarConFaceId } from "@/lib/passkeys-client"

interface AuthContextType {
  usuario: Usuario | null
  session: Session | null
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>
  /** Pide Face ID / Touch ID; el servidor verifica la firma y dice qué usuario es. */
  loginConFaceId: () => Promise<{ success: boolean; error?: string; cancelado?: boolean }>
  logout: () => Promise<void>
  tienePermiso: (permiso: keyof (typeof permisos)["administrador"]) => boolean
  isLoading: boolean
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [usuario, setUsuario] = useState<Usuario | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  // Cargar y validar sesión al montar
  useEffect(() => {
    const initSession = async () => {
      const sessionId = localStorage.getItem("crm-session-id")
      if (sessionId) {
        const validation = await sessionManager.validateSession(sessionId)
        if (validation.valid && validation.session) {
          const usuarioEncontrado = usuarios.find((u) => u.id === validation.session!.userId)
          if (usuarioEncontrado && usuarioEncontrado.activo) {
            setUsuarioBitacora(usuarioEncontrado.email)
            setUsuario(usuarioEncontrado)
            setSession(validation.session)
          } else {
            await cleanupSession()
          }
        } else {
          await cleanupSession()
        }
      }
      setIsLoading(false)
    }

    initSession()
  }, [])

  const login = async (email: string, password: string): Promise<{ success: boolean; error?: string }> => {
    try {
      // Rate limiting para prevenir fuerza bruta
      const rateCheck = await rateLimiter.checkLimit(email, 'login')
      if (!rateCheck.allowed) {
        await auditLogger.log({
          eventType: AuditEventType.RATE_LIMIT_EXCEEDED,
          resource: 'auth',
          action: 'login_attempt',
          userEmail: email,
          success: false,
          details: { reason: 'rate_limit_exceeded' },
        })

        return {
          success: false,
          error: `Demasiados intentos. Intenta de nuevo en ${rateCheck.retryAfter} segundos.`,
        }
      }

      // Buscar usuario y verificar la contraseña en la base (el hash nunca llega al navegador)
      const correo = email.trim().toLowerCase()
      const usuarioEncontrado = usuarios.find((u) => u.email.toLowerCase() === correo && u.activo)
      let contrasenaValida = false
      if (usuarioEncontrado && password) {
        // El servidor verifica y entrega la cookie de sesión firmada (la piden Archivos y Drive).
        const respuesta = await fetch('/api/sesion/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: correo, password }),
        }).catch(() => null)
        if (respuesta && (respuesta.ok || respuesta.status === 401 || respuesta.status === 400)) {
          contrasenaValida = respuesta.ok
        } else {
          // Si la ruta no responde, se verifica como antes para no dejar a nadie fuera del CRM.
          const { data, error } = await supabase.rpc('verificar_contrasena', { p_email: correo, p_password: password })
          if (error) {
            console.error('Error al verificar contraseña:', error.message)
            return { success: false, error: 'No fue posible verificar la contraseña. Intenta de nuevo.' }
          }
          contrasenaValida = data === true
        }
      }

      if (!usuarioEncontrado || !contrasenaValida) {
        // Log intento fallido
        await auditLogger.log({
          eventType: AuditEventType.LOGIN_FAILED,
          resource: 'auth',
          action: 'login',
          userEmail: email,
          success: false,
          details: { reason: usuarioEncontrado ? 'invalid_password' : 'user_not_found' },
        })

        return { success: false, error: 'Credenciales inválidas' }
      }

      await iniciarSesion(usuarioEncontrado, 'password')
      return { success: true }
    } catch (error) {
      console.error('Error en login:', error)
      return { success: false, error: 'Error al iniciar sesión' }
    }
  }

  const iniciarSesion = async (usuarioEncontrado: Usuario, metodo: 'password' | 'faceid') => {
    // Crear sesión segura
    const newSession = await sessionManager.createSession(
      usuarioEncontrado.id,
      usuarioEncontrado.email,
      usuarioEncontrado.rol
    )

    setUsuarioBitacora(usuarioEncontrado.email)
    setUsuario(usuarioEncontrado)
    setSession(newSession)
    localStorage.setItem("crm-session-id", newSession.id)
    void registrarEnBitacora({
      accion: 'sesion',
      entidad: 'auth',
      descripcion: metodo === 'faceid' ? 'Inició sesión con Face ID' : 'Inició sesión',
    })

    // Registrar en protección de datos
    dataProtectionManager.registerDataSubject(
      usuarioEncontrado.id,
      usuarioEncontrado.email,
      usuarioEncontrado.nombre
    )

    // Log login exitoso
    await auditLogger.log({
      eventType: AuditEventType.LOGIN_SUCCESS,
      userId: usuarioEncontrado.id,
      userEmail: usuarioEncontrado.email,
      userRole: usuarioEncontrado.rol,
      resource: 'auth',
      action: 'login',
      success: true,
      details: { metodo },
    })
  }

  const loginConFaceId = async (): Promise<{ success: boolean; error?: string; cancelado?: boolean }> => {
    try {
      const email = await ingresarConFaceId()
      const usuarioEncontrado = usuarios.find((u) => u.email.toLowerCase() === email.toLowerCase() && u.activo)
      if (!usuarioEncontrado) return { success: false, error: 'El usuario de este Face ID ya no está activo' }
      await iniciarSesion(usuarioEncontrado, 'faceid')
      return { success: true }
    } catch (error: any) {
      if (error?.name === 'NotAllowedError' || error?.name === 'AbortError') return { success: false, cancelado: true }
      console.error('Error en login con Face ID:', error)
      return { success: false, error: error?.message || 'No fue posible entrar con Face ID' }
    }
  }

  const logout = async () => {
    if (session && usuario) {
      // Log logout
      await auditLogger.log({
        eventType: AuditEventType.LOGOUT,
        userId: usuario.id,
        userEmail: usuario.email,
        userRole: usuario.rol,
        resource: 'auth',
        action: 'logout',
        success: true,
      })

      await registrarEnBitacora({ accion: 'sesion', entidad: 'auth', descripcion: 'Cerró sesión' })

      // Terminar sesión
      await sessionManager.terminateSession(session.id, 'User logout')
    }

    await cleanupSession()
  }

  const cleanupSession = async () => {
    void fetch('/api/sesion/', { method: 'DELETE' }).catch(() => {})
    setUsuarioBitacora(null)
    setUsuario(null)
    setSession(null)
    localStorage.removeItem("crm-session-id")
    localStorage.removeItem("crm-usuario") // Legacy cleanup
  }

  const tienePermiso = (permiso: keyof (typeof permisos)["administrador"]): boolean => {
    if (!usuario) return false
    return permisos[usuario.rol][permiso] === true
  }

  return (
    <AuthContext.Provider value={{ usuario, session, login, loginConFaceId, logout, tienePermiso, isLoading }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error("useAuth debe usarse dentro de un AuthProvider")
  }
  return context
}
