# Running Sento for real

There are two ways, and the first grows into the second:

- **Small:** one program and one Postgres, on Railway, Render or any other host that runs a
  `Dockerfile`. Right for trying it out, for showing it, and for the first town.
- **Large:** many servers behind a CDN in the AWS cloud, written down in `infra/terraform`.

## Small: one program

The image runs the web app, the API and the worker together. At its first start it makes its
tables by itself. All it needs is `DATABASE_URL`.

| Setting | Meaning |
| --- | --- |
| `DATABASE_URL` | The Postgres. On Railway: `${{Postgres.DATABASE_URL}}` |
| `OPERATOR_PASSWORD` | Makes the account that lets new venues in: `operator@example.com`, or the address in `OPERATOR_EMAIL`. At least twelve characters, and not the one from the README: a site that others can reach does not start with that. The password here always wins, so this is also how you change it. |
| `SAMPLE_VENUES` | `yes` fills the country with 96 invented restaurants and bars. `no` hides them again. |
| `ALLOW_FAKE_PAYMENTS` | `yes` lets people "pay" without money, for as long as there are no Stripe keys. |
| `WEB_ORIGIN` | The address people type, once you have a domain of your own. Railway's and Render's own addresses are found by themselves. |
| `REDIS_URL` | Only when more than one copy runs. |

The rest is in `.env.example`.

### Railway

1. **New project**, then **Database: PostgreSQL**.
2. **Create: GitHub repository**, and choose this one. Railway finds the `Dockerfile`. If the repository is not in the
   list, let [Railway's GitHub app](https://github.com/apps/railway-app/installations/new) see it first.
3. In the service, under **Variables**: `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`, `SAMPLE_VENUES` = `yes`,
   `ALLOW_FAKE_PAYMENTS` = `yes`, and an `OPERATOR_PASSWORD` of your own.
4. Under **Settings**: the region Amsterdam for both, `/readyz` as healthcheck path, and **Generate domain**.
   Set `WEB_ORIGIN` to that address; links in emails use it.

### Render

**New: Blueprint**, and choose this repository. `render.yaml` says the rest. Render makes the operator's
password itself; read it under **Environment** on the page of the service. A free service goes to sleep
after a quarter of an hour without visitors and needs about a minute to wake up, and a free
database is deleted after a month. So this is a place to try things, not to live.

### From trying to real

1. **Stripe.** Make an account, switch Connect on (it pays the venues), and set its two keys:
   `STRIPE_PUBLISHABLE_KEY` and `STRIPE_SECRET_KEY`. The server does the rest when it starts: it asks Stripe to report
   payments, registers your address for Apple Pay and Google Pay, and makes a list of ways to pay that is called
   Sento, with iDEAL, cards, both wallets and Bancontact. Change that list in Stripe under **Settings: Payment
   methods**. Start with the test keys: everything looks and works like the real thing, and no money moves. To change
   to real money, set the live keys, `COMPANY`, `CONTACT_EMAIL` and `SAMPLE_VENUES=no`; without all of these the server
   does not start. For iDEAL, Stripe wants to see your company number and an address to write to on the site, so put
   both in there. What was pretended or tested before stays pretend: it never turns into a real refund or payout, and
   venues enter their bank details again.
2. **Google.** Make an OAuth client ("Web application") with your address as an authorised JavaScript origin, and
   set `GOOGLE_CLIENT_ID`. The button appears by itself. On Google's Branding page, give the addresses `/privacy` and
   `/terms` of your site, and then publish the app on the Audience page.
3. **Emails.** Make an account at [resend.com](https://resend.com), make a key that may only send, and set it as
   `RESEND_API_KEY`. Resend works over HTTPS. Railway closes the ports for SMTP below its Pro plan, so a mail server
   (`SMTP_URL`) only works there on a bigger one. Until you have a domain, Resend writes to nobody but you. After
   that, add the domain at Resend and set `MAIL_FROM`, such as `Sento <hello@your-domain>`: from then on everybody
   gets confirmations, and people can get a new password. Guests who typed their address confirm it with a code
   before their first table without a deposit.
4. **Who you are.** Set `COMPANY` (name, address, company number) and `CONTACT_EMAIL`. Both appear on `/privacy` and
   `/terms`, and answers to our mails go to the second one. What those pages say is in
   `apps/web/src/i18n/en.ts`. Let a lawyer read it before you take real money.
5. **A domain.** Point it at the host, set `WEB_ORIGIN`, and add it to Google's list of origins.
6. Set `SAMPLE_VENUES=no` when the first real places are in. From then on search engines may show the site. Add it once to
   Google Search Console with `/sitemap.xml`, which lists every real place.

`npm run check` tries the keys in your `.env`, with Stripe's test keys only: it charges a test card, sends part of it
back, goes to the bank and closes the payment there, opens a payout account and closes it again, and sends an email to a
test address of Resend. On a server the same check is `node dist/check.mjs`.

## Large: AWS

This setup has been validated and run against a simulated AWS, **not yet applied to a real
account**. Expect to spend a day on the first one.

### Before you start

| You need | For |
| --- | --- |
| An AWS account | Everything below |
| A domain with a hosted zone in Route 53 | The address, certificates |
| A Stripe account with Connect switched on | Deposits, refunds, payouts to venues |
| A Google Cloud OAuth client ("Web application", with your address as an authorised JavaScript origin) | "Continue with Google" |
| An SMTP account, for example Amazon SES | Emails |
| A lawyer | Keeping deposits, terms, privacy, the drinking age in each country |

### The first deploy

1. Create a private, encrypted S3 bucket for the Terraform state, and switch on the
   `backend "s3"` block in `infra/terraform/versions.tf`. The state contains
   database passwords.
2. Copy `terraform.tfvars.example` to `terraform.tfvars` and fill it in. Git
   ignores that file.
3. The servers need an image before they can start, so first make the place it is kept:

   ```sh
   cd infra/terraform
   tofu init
   tofu apply -target=aws_ecr_repository.server -target=aws_ecr_replication_configuration.copies
   ```

   Commit the `.terraform.lock.hcl` that this writes.

4. In Stripe, add a webhook for `https://your-domain/v1/webhooks/payments` with the events
   `payment_intent.succeeded` and `refund.failed`, and copy its signing secret. Do all of
   this in test mode first.
5. Let GitHub into the AWS account without a stored key:
   [GitHub's guide](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws)
   shows the role to make. Limit it to this repository and to the environment
   `production`.
6. In GitHub, create the environment `production` with the variables `AWS_ROLE`,
   `DOMAIN`, `COMPANY`, `CONTACT_EMAIL`, `ALARM_EMAIL`, `OPERATOR_EMAIL`, `STRIPE_PUBLISHABLE_KEY` and `GOOGLE_CLIENT_ID`, and the
   secrets `OPERATOR_PASSWORD`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `SMTP_URL`.
7. Run the **Deploy** workflow. The first time it also makes the databases, which
   takes a while.
8. Confirm the alarm email that AWS sends you.
9. List a venue, book a table there with a
   [Stripe test card](https://docs.stripe.com/testing), cancel it, and see the refund in
   Stripe. Then switch to live keys.

The sizes are in `variables.tf`. Change them there and not in `terraform.tfvars`, which
the workflow never sees. The defaults start small, but servers and standby databases cost
money even when nobody books, about €330 a month: [what it costs to grow](COSTS.md) has the numbers. Put them into the
[AWS calculator](https://calculator.aws) before step 7.

### Every deploy after that

Run the same workflow. Each new server first applies new migrations, then takes
requests. A build that does not start is taken back by itself.

Old and new servers run side by side for a few minutes. So a migration must leave
the previous version working: add first, use it, and remove in a later deploy.

## What wakes you up

| Alarm | Look at |
| --- | --- |
| Errors in the log | The log group of that region, for example `/sento-eu/server`. A failed refund or payout is retried for ever, more and more slowly; the message says why. |
| Requests answered with a server error, or slow | Is a database near its largest size? Then the log. |
| Servers that do not answer | The last deploy, then the log |
| An email that there is a new place to check | The venue app, under **To check**. Look up its KVK number, and find it on Google Maps. Ring the number that Google or its own website gives, not the one in the form: anybody can list somebody else's restaurant. Then approve or decline it. |
| Somebody asks how it is going, such as an investor | The venue app, under **Whole site**. While the invented places are open it counts what people try there. After that, only real places and real bookings. |
| An email that somebody reported a place | The venue app, under **To check**. Look at the page of the place. Leave it, or take it offline and say why. If it was never real, call off its bookings there: the guests get everything back. |
| An email that a refund came back | The guest's bank did not take it, and the money is in your Stripe balance again. Ask the guest for another account. |
| Database near its largest size | Raise `database_max`. If one region stays busy, plan to split it. |
| A page broke in somebody’s browser | The log line has the page, the message and where in the code. It came from outside, so read it as a hint, not as a fact. |
| No worker is running | Live updates, emails, refunds and payouts are waiting. Nothing is lost. |

Every program also reports its numbers in Prometheus format on port 9464
(`/metrics`): holds won and lost, no-shows, open live connections, jobs by outcome, pages
that broke in a browser.

## Checking the money

The books in each region must add up to zero, always:

```sql
SELECT sum(amount) FROM ledger;
```

`processor` should match the balance at Stripe, and `venue:…` is what a venue has
earned and not yet received (a negative number means we owe them).

## Another country

The app is open in the Netherlands only. To open the next one:

1. **The market:** a row in `MARKETS` in `packages/seed/src/markets.ts`, with its time zone, currency and drinking
   age. Have the age and the rules on keeping deposits checked there.
2. **The map:** `apps/web/scripts/make-maps.py` draws the Netherlands from open data. Its first lines say which. The box
   the map may not leave is `NETHERLANDS` in `apps/web/src/map/CountryMap.tsx`.
3. **The words:** a file next to `apps/web/src/i18n/en.ts`.
4. **The place it runs:** nothing, as long as it may live in the region you have. For a region of its own, set
   `second_region = true` in Terraform. It is in Virginia; for elsewhere, copy the `us` blocks in `main.tf`. The name of
   a region becomes part of every id, so choose one you can live with.

## Backups

On AWS, Aurora keeps fourteen days and can go back to any second in them. On Railway, switch
backups on for the volume of the database. Render's free database has none. Practise a restore before you need one.
