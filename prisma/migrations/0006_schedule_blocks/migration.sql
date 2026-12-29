-- Times the washer closes to new bookings (lunch, days off, holidays).
CREATE TABLE public.schedule_blocks (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  starts_at TIMESTAMPTZ(6) NOT NULL,
  ends_at TIMESTAMPTZ(6) NOT NULL,
  whole_day BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT schedule_blocks_pkey PRIMARY KEY (id),
  CONSTRAINT schedule_blocks_order_check CHECK (ends_at > starts_at)
);
CREATE INDEX schedule_blocks_ends_at_idx ON public.schedule_blocks (ends_at);

-- Same rule as migration 0005: only the server reads and writes.
ALTER TABLE public.schedule_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.schedule_blocks FROM PUBLIC;
DO $$
DECLARE
  role_name TEXT;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.schedule_blocks FROM %I', role_name);
    END IF;
  END LOOP;
END
$$;
