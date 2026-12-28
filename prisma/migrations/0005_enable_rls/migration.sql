-- Supabase exposes the public schema to anyone holding the anon key, which is public.
-- All access goes through the Next.js API (Prisma connects as the table owner, which
-- bypasses RLS), so the browser roles get no policy and no privilege. Policies and
-- grants created by hand in the dashboard are removed too.
DO $$
DECLARE
  table_name TEXT;
  role_name TEXT;
  policy_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'customers', 'vehicles', 'service_packages', 'bookings',
    'booking_status_history', 'notification_logs', 'rate_limit_buckets'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    FOR policy_name IN
      SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = table_name
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', policy_name, table_name);
    END LOOP;
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', table_name);
    FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', table_name, role_name);
      END IF;
    END LOOP;
  END LOOP;
END
$$;
