# Setting up Razorpay

Do this in **Test Mode** first. Test keys start with `rzp_test_` and take no real money.

1. In the Razorpay dashboard, make sure **Subscriptions** is enabled for the account.
2. **Account & Settings → API Keys**: generate a key. Put both parts in `.env`:

   ```
   RAZORPAY_KEY_ID=rzp_test_...
   RAZORPAY_KEY_SECRET=...
   ```

3. **Webhooks → Add**: URL `https://<PUBLIC_BASE_URL host>/webhooks/razorpay`, with a long random
   secret. Put the same secret in `.env` as `RAZORPAY_WEBHOOK_SECRET`. Choose these events:
   - `subscription.authenticated`, `subscription.activated`, `subscription.charged`
   - `subscription.pending`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`
   - `order.paid`
4. **Payment capture**: set it to automatic. Otherwise top-ups are authorised but never paid.
5. Restart the API and workers. Plans are created in Razorpay by the app; don't add them by hand.

Webhooks are what add minutes at each renewal, so they need a public address that stays up.

## Try it

On **Plan & minutes**, choose Solo and pay with one of Razorpay's test cards or UPI IDs. 225 minutes
should appear. Then try a top-up, a switch to Agency, and a cancellation.

## Going live

Create live keys and a live webhook, and replace all three values. Test and live plans are kept apart.

Prices include all taxes: customers pay exactly the price shown. If you are registered for GST, 18% GST
is part of that amount (Rs 762.56 of Rs 4,999), so set aside that share and issue GST invoices.

# Giving each customer their own calling number

Every paying agency gets its own number. Sarvam has no API for renting them, so keep a few spare:

1. In Sarvam: **Deploy → Phone Numbers → Sarvam Vobiz → Buy Number** (KYC is needed the first time).
2. Add it here. `connectionId` is only needed if it differs from `SARVAM_CONNECTION_ID`:

   ```
   curl -X POST http://localhost:4000/admin/calling-numbers -H "x-admin-api-key: $ADMIN_API_KEY" \
     -H "content-type: application/json" -d '{"phone":"+918012345678"}'
   ```

New customers get the oldest spare number when their first payment arrives. If there is none, they use
the shared number, and get the next one you add. To see spare numbers and who is waiting, send a GET to
the same address. Keep enough Sarvam credit: if a rental can't be renewed the number is lost at once.
