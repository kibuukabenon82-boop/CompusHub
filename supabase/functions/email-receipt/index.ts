import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const jsonResponse = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });

const escapeHtml = (value: unknown) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
})[character] ?? character);

const formatPrice = (value: number) => `UGX ${value.toLocaleString("en-UG")}`;

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse(405, { error: "Method not allowed" });

  const authorization = request.headers.get("Authorization");
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return jsonResponse(401, { error: "Sign in as an admin to send receipts" });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  const sender = Deno.env.get("RESEND_FROM_EMAIL");
  if (!supabaseUrl || !serviceRoleKey || !resendApiKey || !sender) {
    return jsonResponse(500, { error: "Receipt email is not configured. Set the required Edge Function secrets." });
  }

  try {
    const authClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
    });
    const { data: { user }, error: authError } = await authClient.auth.getUser(token);
    if (authError || !user || user.app_metadata?.role !== "admin") {
      return jsonResponse(403, { error: "Only an authorized admin can send receipts" });
    }

    let payload: { orderId?: unknown };
    try {
      payload = await request.json();
    } catch {
      return jsonResponse(400, { error: "Request body must be valid JSON" });
    }
    if (typeof payload.orderId !== "string" && typeof payload.orderId !== "number") {
      return jsonResponse(400, { error: "A valid order ID is required" });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    const { data: order, error: orderError } = await adminClient
      .from("orders")
      .select("id, customer, customer_email, total, status, created_at, receipt_items")
      .eq("id", payload.orderId)
      .maybeSingle();

    if (orderError) {
      console.error("Could not load receipt order:", orderError.message);
      return jsonResponse(500, { error: "Could not load order details" });
    }
    if (!order) return jsonResponse(404, { error: "Order not found" });
    if (!order.customer_email) return jsonResponse(400, { error: "This order has no saved customer email address" });
    if (!Array.isArray(order.receipt_items) || order.receipt_items.length === 0) {
      return jsonResponse(400, { error: "This order has no saved receipt items" });
    }
    if (!Number.isFinite(Number(order.total))) {
      return jsonResponse(400, { error: "The saved order total is invalid" });
    }

    const items = order.receipt_items.map((item: { name?: unknown; price?: unknown; quantity?: unknown }) => ({
      name: String(item.name ?? ""),
      price: Number(item.price),
      quantity: Number(item.quantity)
    }));
    if (items.some((item) => !item.name || !Number.isFinite(item.price) || !Number.isInteger(item.quantity) || item.quantity < 1)) {
      return jsonResponse(400, { error: "Saved receipt items are invalid" });
    }

    const lines = items.map((item) => `${item.quantity} x ${item.name} — ${formatPrice(item.price * item.quantity)}`);
    const htmlItems = items.map((item) =>
      `<tr><td>${escapeHtml(item.name)} × ${item.quantity}</td><td>${escapeHtml(formatPrice(item.price * item.quantity))}</td></tr>`
    ).join("");
    const createdAt = new Date(order.created_at).toLocaleString("en-UG");
    const html = `<h1>CompusHub order receipt</h1><p>Order <strong>${escapeHtml(order.id)}</strong></p><p>Customer: ${escapeHtml(order.customer)}</p><p>Date: ${escapeHtml(createdAt)}</p><table><tbody>${htmlItems}</tbody><tfoot><tr><th>Total</th><th>${escapeHtml(formatPrice(Number(order.total)))}</th></tr></tfoot></table><p>Status: ${escapeHtml(order.status)}</p>`;
    const text = [
      "CompusHub order receipt",
      `Order: ${order.id}`,
      `Customer: ${order.customer}`,
      `Date: ${createdAt}`,
      ...lines,
      `Total: ${formatPrice(Number(order.total))}`,
      `Status: ${order.status}`
    ].join("\n");

    const resendResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: sender,
        to: [order.customer_email],
        subject: `Your CompusHub receipt for order ${order.id}`,
        html,
        text
      })
    });
    if (!resendResponse.ok) {
      const details = await resendResponse.text();
      console.error("Resend rejected receipt email:", resendResponse.status, details);
      return jsonResponse(502, { error: "The email provider could not send the receipt. Check the Resend sender and API key." });
    }

    return jsonResponse(200, { sent: true, email: order.customer_email });
  } catch (error) {
    console.error("Receipt function failed:", error);
    return jsonResponse(500, { error: "Unexpected error sending receipt" });
  }
});
