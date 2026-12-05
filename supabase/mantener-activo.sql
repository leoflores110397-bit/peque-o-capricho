-- =====================================================================
-- Función mínima para que una tarea diaria de GitHub mantenga el proyecto
-- activo (Supabase pausa los proyectos gratis después de 7 días sin uso).
-- No devuelve ningún dato del local. Correr una vez en SQL Editor.
-- =====================================================================
create or replace function public.ping()
returns text language sql stable as $$ select 'ok'::text $$;
grant execute on function public.ping() to anon, authenticated;
