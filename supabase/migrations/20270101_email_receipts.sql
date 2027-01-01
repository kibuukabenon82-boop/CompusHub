ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS customer_email text,
  ADD COLUMN IF NOT EXISTS receipt_items jsonb;

CREATE OR REPLACE FUNCTION public.place_order(
  p_customer text,
  p_phone text,
  p_location text,
  p_address text,
  p_items jsonb,
  p_customer_email text
)
RETURNS TABLE(order_id text, order_total numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  placed_order record;
  item_snapshot jsonb;
BEGIN
  IF p_customer_email IS NULL
     OR p_customer_email !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RAISE EXCEPTION 'A valid customer email address is required';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Order items must be an array';
  END IF;

  SELECT * INTO placed_order
  FROM public.place_order(p_customer, p_phone, p_location, p_address, p_items);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The order could not be created';
  END IF;

  SELECT jsonb_agg(
    jsonb_build_object(
      'name', product.name,
      'price', product.price,
      'quantity', (requested.item ->> 'quantity')::integer
    )
    ORDER BY requested.position
  )
  INTO item_snapshot
  FROM jsonb_array_elements(p_items) WITH ORDINALITY AS requested(item, position)
  JOIN public.products AS product
    ON product.id::text = requested.item ->> 'id';

  IF item_snapshot IS NULL OR jsonb_array_length(item_snapshot) <> jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'Could not create a complete receipt for this order';
  END IF;

  UPDATE public.orders
  SET customer_email = lower(trim(p_customer_email)),
      receipt_items = item_snapshot
  WHERE id::text = placed_order.order_id::text;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The order was created but its receipt details could not be saved';
  END IF;

  RETURN QUERY SELECT placed_order.order_id::text, placed_order.order_total::numeric;
END;
$$;

REVOKE ALL ON FUNCTION public.place_order(text, text, text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.place_order(text, text, text, text, jsonb, text) TO anon, authenticated;
