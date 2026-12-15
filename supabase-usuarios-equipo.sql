-- =====================================================
-- Resto del equipo (mismo perfil que Maggie, Gael y Montse).
-- Correr en el SQL Editor de Supabase: sin estas filas no pueden entrar.
-- Las contraseñas no están en este archivo, sólo su hash bcrypt.
-- =====================================================

INSERT INTO public.usuarios (nombre, email, rol, activo) VALUES
  ('Rosario Ferro', 'rosario@crm.com', 'gerencia', true),
  ('Miriam Ortiz', 'miriam@crm.com', 'gerencia', true),
  ('Socorro Gallardo', 'socorro@crm.com', 'gerencia', true),
  ('Rocío Aguilera', 'rocio@crm.com', 'gerencia', true),
  ('Bernardo Aguilera', 'bernardo@crm.com', 'gerencia', true),
  ('Blanca Prado', 'blanca@crm.com', 'gerencia', true)
ON CONFLICT (email) DO NOTHING;

INSERT INTO public.usuarios_credenciales (email, password_hash) VALUES
  ('rosario@crm.com', '$2a$10$r5bdpwv.5Cdu4WafWrxe6uvu8/3pU5/qm.bJwqO5zYdgmGngkoWxG'),
  ('miriam@crm.com', '$2a$10$2X.bIy7fCJU5sv.xFpdwLOLHZolydOXyPVJhCHZjNzU7O2jr0N/x2'),
  ('socorro@crm.com', '$2a$10$/2eRnxPJD51HJmcBllq1Hez0Q50TqvWC4cGVSwHU2JzaRQoxq2edy'),
  ('rocio@crm.com', '$2a$10$UIKh19eGCTUwWcuYRCHW9eYTTf9XKg6zenDePmCXflzFwXA6GE.oa'),
  ('bernardo@crm.com', '$2a$10$oakSWaoq0fX6OfIshjxgGeAN1oAC9J83/.csp46JIxb8ovoPeXWAe'),
  ('blanca@crm.com', '$2a$10$mvMciaz.maq.B7njNnlojuRQTG0ATX5OZVdS3eUupjeuZKzsFMBfG')
ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, actualizado_en = now();
