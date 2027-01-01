# Connect CompusHub to Supabase

This is a static website. It connects from the browser to Supabase and does not need the Express server or a database connection string.

1. The project URL and publishable key are configured in `supabase-config.js`. Update the URL there if you use a different Supabase project.
2. For an existing setup, run `supabase/product-images-migration.sql` in **SQL Editor** to add the image path, create/configure the public `product-images` bucket, and install admin-only Storage policies. Run `supabase/order-status-messages-migration.sql` as well to enable admin customer updates and order tracking. For a new setup, run all of `supabase/schema.sql` instead.
4. In **Authentication > Settings**, disable new user sign-ups. In **Authentication > Users**, create your admin user with an email and password.
5. In SQL Editor, mark that account as an admin. Replace the email below with the admin user's email and run:

	```sql
	UPDATE auth.users
	SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
	WHERE email = 'admin@example.com';
	```

6. Sign in through the **Admin** button using that email and password. If you had already signed in before assigning the admin role, sign out and back in to refresh the role claim.
7. Open `index.html` using VS Code Live Server, or deploy the project files to a static host such as GitHub Pages or Netlify. No Node backend is needed.

The publishable key is designed to be visible in browser code. Never put a Supabase secret/service-role key in this website. The SQL policies restrict catalog and order management to the admin account, and the order function calculates totals from the database catalog. Product photo files are public for storefront display, but only admins can upload or delete them. Existing data in a local SQLite database is not migrated automatically.

## Email receipts

1. Run `supabase/migrations/20270101_email_receipts.sql` in the Supabase SQL Editor. It adds customer email and item snapshots to orders and wraps the existing `place_order` RPC so prices are read from the database. Until this migration is applied, checkout falls back to the existing order RPC and places orders without saving the email.
2. In Supabase **Project Settings > Edge Functions > Secrets**, set `RESEND_API_KEY` and `RESEND_FROM_EMAIL`. The sender address must be verified with Resend. Do not put these secrets in the website or repository.
3. Deploy `supabase/functions/email-receipt` with the Supabase CLI (`supabase functions deploy email-receipt --project-ref whszrnlylrnqzjetmtgr`).
4. Customers enter an email during checkout. Admins can send a receipt from the order row. Orders created before this migration have no saved email or item snapshot and cannot receive a receipt through the button.