-- MedSync Phase 2: inventory, batch tracking, audit transactions, and redistribution.
-- Additive migration; it does not alter or delete identity data.
BEGIN;

-- Keep the existing Auth trigger; capture the name supplied by the new request-access form.
CREATE OR REPLACE FUNCTION medsync_private.on_auth_user_created()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_name text;
BEGIN
  v_name := left(btrim(coalesce(NEW.raw_user_meta_data->>'full_name', '')), 150);
  INSERT INTO public.profiles(user_id, full_name)
  VALUES (NEW.id, v_name) ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TABLE public.medicines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  generic_name text NOT NULL,
  strength text NOT NULL,
  dosage_form text NOT NULL,
  category text NOT NULL DEFAULT 'General',
  unit text NOT NULL DEFAULT 'units',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT medicine_generic_name_length CHECK (char_length(btrim(generic_name)) BETWEEN 2 AND 150),
  CONSTRAINT medicine_strength_length CHECK (char_length(btrim(strength)) BETWEEN 1 AND 80),
  CONSTRAINT medicine_form_length CHECK (char_length(btrim(dosage_form)) BETWEEN 1 AND 80),
  CONSTRAINT medicine_unit_length CHECK (char_length(btrim(unit)) BETWEEN 1 AND 30)
);
CREATE UNIQUE INDEX medicines_normalized_identity_uq ON public.medicines
  (lower(btrim(generic_name)), lower(btrim(strength)), lower(btrim(dosage_form)));

CREATE TABLE public.medicine_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  medicine_id uuid NOT NULL REFERENCES public.medicines(id) ON DELETE RESTRICT,
  lot_number text NOT NULL,
  expiration_date date NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','quarantined','disposed')),
  created_by uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT medicine_batch_lot_length CHECK (char_length(btrim(lot_number)) BETWEEN 1 AND 80),
  UNIQUE (medicine_id, lot_number)
);
CREATE INDEX medicine_batches_expiration_idx ON public.medicine_batches(expiration_date);
CREATE INDEX medicine_batches_medicine_idx ON public.medicine_batches(medicine_id);

CREATE TABLE public.inventory_stocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id uuid NOT NULL REFERENCES public.health_centers(id) ON DELETE RESTRICT,
  batch_id uuid NOT NULL REFERENCES public.medicine_batches(id) ON DELETE RESTRICT,
  quantity integer NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (center_id, batch_id)
);
CREATE INDEX inventory_stocks_center_idx ON public.inventory_stocks(center_id);

CREATE TABLE public.stock_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id uuid NOT NULL REFERENCES public.health_centers(id) ON DELETE RESTRICT,
  batch_id uuid NOT NULL REFERENCES public.medicine_batches(id) ON DELETE RESTRICT,
  transaction_type text NOT NULL CHECK (transaction_type IN ('stock_in','stock_out','adjustment_in','adjustment_out','transfer_in','transfer_out')),
  quantity integer NOT NULL CHECK (quantity > 0),
  note text,
  redistribution_request_id uuid,
  created_by uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stock_transaction_note_length CHECK (note IS NULL OR char_length(note) <= 500)
);
CREATE INDEX stock_transactions_center_created_idx ON public.stock_transactions(center_id, created_at DESC);
CREATE INDEX stock_transactions_batch_idx ON public.stock_transactions(batch_id, created_at DESC);

CREATE TABLE public.redistribution_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_center_id uuid NOT NULL REFERENCES public.health_centers(id) ON DELETE RESTRICT,
  destination_center_id uuid NOT NULL REFERENCES public.health_centers(id) ON DELETE RESTRICT,
  requester_user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','fulfilled','cancelled')),
  note text,
  reviewed_by uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT redistribution_different_centers CHECK (source_center_id <> destination_center_id),
  CONSTRAINT redistribution_note_length CHECK (note IS NULL OR char_length(note) <= 1000)
);
CREATE INDEX redistribution_source_status_idx ON public.redistribution_requests(source_center_id, status, created_at DESC);
CREATE INDEX redistribution_destination_status_idx ON public.redistribution_requests(destination_center_id, status, created_at DESC);
ALTER TABLE public.stock_transactions ADD CONSTRAINT stock_transactions_request_fk
  FOREIGN KEY (redistribution_request_id) REFERENCES public.redistribution_requests(id) ON DELETE RESTRICT;

CREATE TABLE public.redistribution_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.redistribution_requests(id) ON DELETE CASCADE,
  batch_id uuid NOT NULL REFERENCES public.medicine_batches(id) ON DELETE RESTRICT,
  quantity integer NOT NULL CHECK (quantity > 0),
  UNIQUE (request_id, batch_id)
);

CREATE FUNCTION medsync_private.has_any_center_role(p_roles text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL
    AND medsync_private.is_active_user(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.center_memberships m
      JOIN public.health_centers c ON c.id = m.center_id
      WHERE m.user_id = auth.uid() AND m.status = 'active' AND c.status = 'active'
        AND m.role = ANY(p_roles)
    );
$$;
REVOKE ALL ON FUNCTION medsync_private.has_any_center_role(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION medsync_private.has_any_center_role(text[]) TO authenticated;

CREATE POLICY centers_read_active_network_for_inventory ON public.health_centers FOR SELECT TO authenticated
USING (status = 'active' AND (SELECT medsync_private.has_any_center_role(ARRAY['manager','staff'])));

CREATE POLICY profiles_read_center_manager ON public.profiles FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM public.center_memberships target
  WHERE target.user_id = profiles.user_id
    AND medsync_private.has_center_role(target.center_id, 'manager')
));

CREATE TRIGGER medicines_touch BEFORE UPDATE ON public.medicines
FOR EACH ROW EXECUTE FUNCTION medsync_private.touch_updated_at();
CREATE TRIGGER inventory_stocks_touch BEFORE UPDATE ON public.inventory_stocks
FOR EACH ROW EXECUTE FUNCTION medsync_private.touch_updated_at();
CREATE TRIGGER redistribution_requests_touch BEFORE UPDATE ON public.redistribution_requests
FOR EACH ROW EXECUTE FUNCTION medsync_private.touch_updated_at();

REVOKE ALL ON public.medicines, public.medicine_batches, public.inventory_stocks,
  public.stock_transactions, public.redistribution_requests, public.redistribution_items
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.medicines, public.medicine_batches, public.inventory_stocks,
  public.stock_transactions, public.redistribution_requests, public.redistribution_items
  TO authenticated;
GRANT ALL ON public.medicines, public.medicine_batches, public.inventory_stocks,
  public.stock_transactions, public.redistribution_requests, public.redistribution_items
  TO service_role;

ALTER TABLE public.medicines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.medicine_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_stocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.redistribution_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.redistribution_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY medicines_read ON public.medicines FOR SELECT TO authenticated
USING ((SELECT medsync_private.is_system_admin()) OR (SELECT medsync_private.has_any_center_role(ARRAY['manager','staff'])));
CREATE POLICY medicine_batches_read ON public.medicine_batches FOR SELECT TO authenticated
USING ((SELECT medsync_private.is_system_admin()) OR (SELECT medsync_private.has_any_center_role(ARRAY['manager','staff'])));
CREATE POLICY inventory_stocks_read ON public.inventory_stocks FOR SELECT TO authenticated
USING ((SELECT medsync_private.is_system_admin()) OR medsync_private.has_center_role(center_id, NULL));
CREATE POLICY stock_transactions_read ON public.stock_transactions FOR SELECT TO authenticated
USING ((SELECT medsync_private.is_system_admin()) OR medsync_private.has_center_role(center_id, NULL));
CREATE POLICY redistribution_requests_read ON public.redistribution_requests FOR SELECT TO authenticated
USING ((SELECT medsync_private.is_system_admin()) OR medsync_private.has_center_role(source_center_id, NULL) OR medsync_private.has_center_role(destination_center_id, NULL));
CREATE POLICY redistribution_items_read ON public.redistribution_items FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM public.redistribution_requests r
  WHERE r.id = request_id
    AND ((SELECT medsync_private.is_system_admin()) OR medsync_private.has_center_role(r.source_center_id, NULL) OR medsync_private.has_center_role(r.destination_center_id, NULL))
));

CREATE FUNCTION public.create_medicine(p_generic_name text, p_strength text, p_dosage_form text, p_category text DEFAULT 'General', p_unit text DEFAULT 'units')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT medsync_private.is_system_admin() THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.medicines(generic_name, strength, dosage_form, category, unit, created_by)
  VALUES (btrim(p_generic_name), btrim(p_strength), btrim(p_dosage_form), btrim(coalesce(p_category, 'General')), btrim(coalesce(p_unit, 'units')), auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE FUNCTION public.create_medicine_batch(p_center_id uuid, p_medicine_id uuid, p_lot_number text, p_expiration_date date, p_initial_quantity integer DEFAULT 0, p_note text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_batch_id uuid;
BEGIN
  IF NOT (medsync_private.is_system_admin() OR medsync_private.has_center_role(p_center_id, 'manager') OR medsync_private.has_center_role(p_center_id, 'staff')) THEN
    RAISE EXCEPTION 'Not authorized for this health center' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.health_centers WHERE id = p_center_id AND status = 'active') THEN
    RAISE EXCEPTION 'Active health center not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_initial_quantity IS NULL OR p_initial_quantity < 0 THEN RAISE EXCEPTION 'Initial quantity cannot be negative' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.medicines WHERE id = p_medicine_id AND status = 'active') THEN
    RAISE EXCEPTION 'Active medicine not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_expiration_date IS NULL OR p_expiration_date <= current_date THEN
    RAISE EXCEPTION 'Batch expiration date must be in the future' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.medicine_batches(medicine_id, lot_number, expiration_date, created_by)
  VALUES (p_medicine_id, btrim(p_lot_number), p_expiration_date, auth.uid()) RETURNING id INTO v_batch_id;
  INSERT INTO public.inventory_stocks(center_id, batch_id, quantity) VALUES (p_center_id, v_batch_id, p_initial_quantity);
  IF p_initial_quantity > 0 THEN
    INSERT INTO public.stock_transactions(center_id, batch_id, transaction_type, quantity, note, created_by)
      VALUES (p_center_id, v_batch_id, 'stock_in', p_initial_quantity, nullif(btrim(p_note), ''), auth.uid());
  END IF;
  RETURN v_batch_id;
END;
$$;

CREATE FUNCTION public.record_stock_transaction(p_center_id uuid, p_batch_id uuid, p_transaction_type text, p_quantity integer, p_note text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid; v_sign integer;
BEGIN
  IF NOT (medsync_private.is_system_admin() OR medsync_private.has_center_role(p_center_id, 'manager') OR medsync_private.has_center_role(p_center_id, 'staff')) THEN
    RAISE EXCEPTION 'Not authorized for this health center' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.health_centers WHERE id = p_center_id AND status = 'active') THEN
    RAISE EXCEPTION 'Active health center not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_transaction_type NOT IN ('stock_in','stock_out','adjustment_in','adjustment_out') OR p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Invalid stock transaction' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.medicine_batches WHERE id = p_batch_id AND status = 'active') THEN
    RAISE EXCEPTION 'Active batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_transaction_type <> 'adjustment_out' AND EXISTS (
    SELECT 1 FROM public.medicine_batches WHERE id = p_batch_id AND expiration_date <= current_date
  ) THEN RAISE EXCEPTION 'Expired batches cannot be received or issued' USING ERRCODE = '22023'; END IF;
  v_sign := CASE WHEN p_transaction_type IN ('stock_in','adjustment_in') THEN 1 ELSE -1 END;
  INSERT INTO public.inventory_stocks(center_id, batch_id, quantity)
    VALUES (p_center_id, p_batch_id, 0) ON CONFLICT (center_id, batch_id) DO NOTHING;
  UPDATE public.inventory_stocks SET quantity = quantity + (v_sign * p_quantity)
    WHERE center_id = p_center_id AND batch_id = p_batch_id AND quantity + (v_sign * p_quantity) >= 0;
  IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient stock for this transaction' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.stock_transactions(center_id, batch_id, transaction_type, quantity, note, created_by)
    VALUES (p_center_id, p_batch_id, p_transaction_type, p_quantity, nullif(btrim(p_note), ''), auth.uid()) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE FUNCTION public.create_redistribution_request(p_source_center_id uuid, p_destination_center_id uuid, p_note text, p_items jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_request_id uuid; v_item jsonb; v_batch_id uuid; v_quantity integer;
BEGIN
  IF NOT (medsync_private.is_system_admin() OR medsync_private.has_center_role(p_source_center_id, 'manager') OR medsync_private.has_center_role(p_source_center_id, 'staff')) THEN
    RAISE EXCEPTION 'Not authorized for the source health center' USING ERRCODE = '42501';
  END IF;
  IF p_source_center_id = p_destination_center_id OR NOT EXISTS (
    SELECT 1 FROM public.health_centers WHERE id = p_destination_center_id AND status = 'active'
  ) THEN RAISE EXCEPTION 'Choose a different active destination center' USING ERRCODE = '22023'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'At least one medicine batch is required' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.redistribution_requests(source_center_id, destination_center_id, requester_user_id, note)
    VALUES (p_source_center_id, p_destination_center_id, auth.uid(), nullif(btrim(p_note), '')) RETURNING id INTO v_request_id;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_batch_id := (v_item->>'batch_id')::uuid;
    v_quantity := (v_item->>'quantity')::integer;
    IF v_quantity IS NULL OR v_quantity <= 0 OR NOT EXISTS (
      SELECT 1 FROM public.inventory_stocks s JOIN public.medicine_batches b ON b.id = s.batch_id
      WHERE s.center_id = p_source_center_id AND s.batch_id = v_batch_id AND s.quantity >= v_quantity AND b.status = 'active' AND b.expiration_date > current_date
    ) THEN RAISE EXCEPTION 'A selected batch has insufficient available stock' USING ERRCODE = '22023'; END IF;
    INSERT INTO public.redistribution_items(request_id, batch_id, quantity) VALUES (v_request_id, v_batch_id, v_quantity);
  END LOOP;
  RETURN v_request_id;
END;
$$;

CREATE FUNCTION public.transition_redistribution_request(p_request_id uuid, p_action text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_request public.redistribution_requests%ROWTYPE; v_item record; v_quantity integer;
BEGIN
  SELECT * INTO v_request FROM public.redistribution_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Redistribution request not found' USING ERRCODE = 'P0002'; END IF;
  IF p_action IN ('approve','reject') THEN
    IF NOT (medsync_private.is_system_admin() OR medsync_private.has_center_role(v_request.destination_center_id, 'manager')) THEN
      RAISE EXCEPTION 'Only the destination manager can review this request' USING ERRCODE = '42501';
    END IF;
    IF v_request.status <> 'pending' THEN RAISE EXCEPTION 'Only pending requests can be reviewed' USING ERRCODE = '22023'; END IF;
    UPDATE public.redistribution_requests SET status = CASE p_action WHEN 'approve' THEN 'approved' ELSE 'rejected' END, reviewed_by = auth.uid(), reviewed_at = now() WHERE id = p_request_id;
  ELSIF p_action = 'cancel' THEN
    IF NOT (medsync_private.is_system_admin() OR v_request.requester_user_id = auth.uid() OR medsync_private.has_center_role(v_request.source_center_id, 'manager')) THEN
      RAISE EXCEPTION 'Not authorized to cancel this request' USING ERRCODE = '42501';
    END IF;
    IF v_request.status <> 'pending' THEN RAISE EXCEPTION 'Only pending requests can be cancelled' USING ERRCODE = '22023'; END IF;
    UPDATE public.redistribution_requests SET status = 'cancelled' WHERE id = p_request_id;
  ELSIF p_action = 'fulfill' THEN
    IF NOT (medsync_private.is_system_admin() OR medsync_private.has_center_role(v_request.destination_center_id, 'manager') OR medsync_private.has_center_role(v_request.destination_center_id, 'staff')) THEN
      RAISE EXCEPTION 'Not authorized to receive this redistribution' USING ERRCODE = '42501';
    END IF;
    IF v_request.status <> 'approved' THEN RAISE EXCEPTION 'Only approved requests can be fulfilled' USING ERRCODE = '22023'; END IF;
    FOR v_item IN SELECT batch_id, quantity FROM public.redistribution_items WHERE request_id = p_request_id ORDER BY batch_id LOOP
      IF NOT EXISTS (SELECT 1 FROM public.medicine_batches WHERE id = v_item.batch_id AND status = 'active' AND expiration_date > current_date) THEN
        RAISE EXCEPTION 'An expired or inactive batch cannot be transferred' USING ERRCODE = '22023';
      END IF;
      SELECT quantity INTO v_quantity FROM public.inventory_stocks WHERE center_id = v_request.source_center_id AND batch_id = v_item.batch_id FOR UPDATE;
      IF v_quantity IS NULL OR v_quantity < v_item.quantity THEN RAISE EXCEPTION 'Source stock is no longer sufficient to fulfill this request' USING ERRCODE = '22023'; END IF;
      UPDATE public.inventory_stocks SET quantity = quantity - v_item.quantity WHERE center_id = v_request.source_center_id AND batch_id = v_item.batch_id;
      INSERT INTO public.inventory_stocks(center_id, batch_id, quantity) VALUES (v_request.destination_center_id, v_item.batch_id, v_item.quantity)
        ON CONFLICT (center_id, batch_id) DO UPDATE SET quantity = public.inventory_stocks.quantity + EXCLUDED.quantity;
      INSERT INTO public.stock_transactions(center_id, batch_id, transaction_type, quantity, note, redistribution_request_id, created_by)
        VALUES (v_request.source_center_id, v_item.batch_id, 'transfer_out', v_item.quantity, 'Redistribution fulfilled', p_request_id, auth.uid()),
               (v_request.destination_center_id, v_item.batch_id, 'transfer_in', v_item.quantity, 'Redistribution received', p_request_id, auth.uid());
    END LOOP;
    UPDATE public.redistribution_requests SET status = 'fulfilled', reviewed_by = auth.uid(), reviewed_at = now() WHERE id = p_request_id;
  ELSE
    RAISE EXCEPTION 'Invalid redistribution action' USING ERRCODE = '22023';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.create_medicine(text,text,text,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_medicine_batch(uuid,uuid,text,date,integer,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_stock_transaction(uuid,uuid,text,integer,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_redistribution_request(uuid,uuid,text,jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.transition_redistribution_request(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_medicine(text,text,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_medicine_batch(uuid,uuid,text,date,integer,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_stock_transaction(uuid,uuid,text,integer,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_redistribution_request(uuid,uuid,text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.transition_redistribution_request(uuid,text) TO authenticated;

COMMIT;
