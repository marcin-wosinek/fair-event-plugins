# Local Mollie checkout testing

Mollie cannot reach a WordPress site on your machine, and it refuses to
create a payment whose webhook URL it cannot reach. On a local site the
**Create test payment** button and a paid ticket purchase therefore fail, even
when the Mollie connection itself works. The development helper in
`dev/mu-plugins/fair-local-mollie-checkout.php` creates the payment without a
webhook URL, in Mollie test mode, so both flows open Mollie's sandbox
checkout.

The helper is not part of any plugin. It lives at the repository root, outside
every plugin directory, so `npm run dist-archive` never packages it. Shipped
code is unchanged: without the helper, Fair Payments Connector keeps sending
its configured webhook URL (`/wp-json/fair-payments-connector/v1/webhook`).

## What it changes

The helper does nothing unless **both** hold:

- `wp-config.php` defines `FAIR_LOCAL_MOLLIE_CHECKOUT` as `true` (the boolean,
  not `'1'`).
- `wp_get_environment_type()` returns `local`, i.e. `WP_ENVIRONMENT_TYPE` is
  `local`. wp-env sites already are.

Then, for every payment the site creates:

- **Test mode is forced.** Every read of the `fair_payment_mode` setting
  returns `test`, so the stored transaction, the Mollie request
  (`testmode=true`) and the settings screen agree. A Live mode saved earlier
  (for example in a copy of a production database) stays saved and comes
  back once the helper is off. A live payment cannot be created while the
  helper is active.
- **The webhook URL is left out.** The helper sets the payment's
  `webhook_url` to `null` through the `fair_payment_before_initiate_payment`
  filter, and the connector omits `webhookUrl` from the request.
- **An admin notice** on every admin screen says that the helper is active.

## Set up

1. **Use a development Mollie profile.** Connect the local site through the
   usual OAuth flow (**Fair Payments Connector → Settings → Connection**) with a Mollie
   account or profile reserved for development, not a production
   organizer's. The helper adds no credentials; the connector stores the
   OAuth tokens encrypted in the database as usual. Never commit tokens, put
   them in `wp-config.php` snippets you share, or paste them into tickets.
2. **Install the helper** as a must-use plugin. Copy it rather than editing
   the copy in place, so the tracked file stays the reference:
    - Docker Compose dev stack (`compose.yml`, port 8080):

        ```bash
        docker compose exec wordpress mkdir -p /var/www/html/wp-content/mu-plugins
        docker compose cp dev/mu-plugins/fair-local-mollie-checkout.php \
          wordpress:/var/www/html/wp-content/mu-plugins/fair-local-mollie-checkout.php
        ```

    - Any other local WordPress: copy the file into its
      `wp-content/mu-plugins/`.

    Do not put it in `e2e/mu-plugins/`: that directory is loaded by the API and
    E2E test sites, which must keep sending the webhook URL.

3. **Opt in** in that site's `wp-config.php`:

    ```php
    define( 'WP_ENVIRONMENT_TYPE', 'local' );
    define( 'FAIR_LOCAL_MOLLIE_CHECKOUT', true );
    ```

    For the Compose stack:

    ```bash
    docker compose run --rm wpcli wp config set WP_ENVIRONMENT_TYPE local
    docker compose run --rm wpcli wp config set FAIR_LOCAL_MOLLIE_CHECKOUT true --raw
    ```

## Verify sandbox mode

1. Any admin screen shows the notice _Local Mollie checkout helper is
   active_. If it is missing, check the two `wp-config.php` constants.
2. **Fair Payments Connector → Settings → Connection** shows Test mode.
3. Select **Create test payment**. A Mollie checkout opens with Mollie's test
   payment screen, where you pick the outcome (paid, failed, cancelled,
   expired, open).
4. Buy a ticket on a paid event. The ticket form also redirects to Mollie's
   test checkout.
5. In the Mollie dashboard, switch to **Test mode**: both payments are listed
   there, and the API reports them with `mode: test`. In WordPress,
   **Fair Payments Connector → Transactions** lists both under the **Test**
   mode filter.

## What status updates you can test locally

Without a webhook, Mollie does not tell WordPress when a payment changes.
WordPress still learns the status whenever it asks Mollie:

- **Buyer return.** After the test checkout, Mollie sends the buyer back to
  the redirect URL. The ticket's return page syncs the payment, so a paid,
  failed or cancelled outcome updates the transaction and signup, and the
  usual confirmations follow.
- **Admin sync.** Opening a transaction in **Fair Payments Connector → Transactions**
  syncs it, and **Sync with Mollie** on the transaction page forces a sync.

What cannot be tested locally: changes Mollie reports while the buyer is not
on the site, e.g. a buyer who closes the tab after paying, a bank transfer
that settles later, an expiry, a refund or a chargeback. These need a webhook
callback that Mollie can reach, such as a tunnel or a deployed staging site;
this helper does not provide one.

## Run due notifications in Docker

The browser return can confirm a payment even when WordPress cannot start
WP-Cron. In Docker, a public site URL such as `https://lamutable.es.localhost`
can resolve to the container's own loopback address. The browser reaches the
host proxy, but WordPress's request to its own `wp-cron.php` fails.

On a development site, inspect the queue with WP-CLI:

```bash
docker compose run --rm wpcli wp cron event list --fields=hook,next_run_gmt
```

For La Mutable's wp-env stack, opt in to running the due jobs from the CLI
container after completing the test checkout:

```bash
docker exec wp-env-lamutablees-61741f01-cli-1 wp cron event run --due-now
```

Use the current CLI container name from `docker ps` if it differs. For
repeated testing, schedule that same command on the host at one-minute
intervals while the local stack is running. WP-CLI runs the jobs directly
inside WordPress and does not need the HTTPS loopback request.

Check the site's Telegram and email destinations and review overdue jobs
before enabling the runner. It processes all due WordPress jobs, including
notifications left in the queue by earlier checkouts. Mollie test mode
still uses the configured notification destinations.

## Turn it off

Remove `wp-content/mu-plugins/fair-local-mollie-checkout.php`, or remove
`FAIR_LOCAL_MOLLIE_CHECKOUT` from `wp-config.php` (or set it to `false`). The
saved payment mode applies again and payments are created with the webhook
URL. Test transactions created meanwhile stay marked as test transactions.
