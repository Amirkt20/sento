import type pg from 'pg';
import { businessDate, KEEP_DAYS, MINUTE, SentoError, type Notice, type ReportVerdict } from '@sento/core';
import { NOBODY } from './config.ts';
import type { Sender } from './letter.ts';
import { answerMail, letterFor, mailFor, newVenueMail, offlineMail, refundFailedMail, reportMail, senderOf, Undeliverable, verdictMail, type Mailer } from './mail.ts';
import { relayOutbox } from './outbox.ts';
import { accountFor } from './payments.ts';
import { newsFor, type News } from './push.ts';
import { keepSamplesFresh } from './seed.ts';
import type { Services } from './services.ts';
import { onWork, transaction, type JobKind } from './tx.ts';

interface Job {
  id: number;
  kind: JobKind;
  payload: Record<string, unknown>;
  attempts: number;
}

export interface Log {
  info: (message: string) => void;
  error: (error: unknown, message: string) => void;
}

/** Not a failure: the job simply cannot be done yet. */
class Later extends Error {
  constructor(message: string, readonly wait = 6 * 60 * MINUTE) {
    super(message);
  }
}

/** After this many tries it is let go. For a mail that takes about a day, because the pauses grow to an hour. A notification is about now. Money is never let go. */
const TRIES: Partial<Record<JobKind, number>> = { notify: 35, new_venue: 35, verdict: 35, report: 35, judged: 35, refund_failed: 35, push: 6, news: 6, offer: 20 };

interface Round {
  /** Do not wait any longer: there is something to do. */
  wake: () => void;
  /** Resolves when the current round has finished. */
  stop: () => Promise<void>;
}

/** Runs `work` again and again, never twice at once. */
function every(ms: number, work: () => Promise<boolean | void>, failed: (error: unknown) => void): Round {
  let stopped = false;
  let called = false;
  let wake: () => void = () => {};
  const loop = (async () => {
    let failures = 0;
    while (!stopped) {
      let more: boolean | void = false;
      called = false;
      try {
        more = await work();
        failures = 0;
      } catch (error) {
        failures++;
        failed(error);
      }
      // More waiting: go straight on. Otherwise rest, and longer while something is down.
      if (!more && !stopped && !(called && !failures)) await new Promise<void>((done) => {
        const timer = setTimeout(done, failures ? Math.max(ms, Math.min(5000, 100 * 2 ** failures)) : ms);
        wake = () => {
          clearTimeout(timer); // left alone, the hourly one would keep the process from ending
          done();
        };
      });
    }
  })();
  return {
    wake: () => {
      called = true;
      wake();
    },
    stop: () => {
      stopped = true;
      wake();
      return loop;
    },
  };
}

/** One old address does not keep the others from hearing it. What may work later comes first, so that it is tried again. */
function allOf(sent: PromiseSettledResult<unknown>[]): void {
  const failures = sent.flatMap((x): unknown[] => (x.status === 'rejected' ? [x.reason] : []));
  if (failures.length) throw failures.find((e) => !(e instanceof Undeliverable)) ?? failures[0];
}

export class Worker {
  private rounds: Round[] = [];

  constructor(private readonly s: Services, private readonly mailer: Mailer, private readonly log: Log) {}

  /**
   * `alone` means that everything runs in this one process. Then nobody else
   * writes to the database, so there is no need to look ten times a second.
   */
  start({ alone = false } = {}): void {
    for (const [region, pool] of this.s.dbs.regions) {
      const failed = (what: string) => (error: unknown) => this.log.error(error, `${what} failed in ${region}`);
      const outbox = every(alone ? 2000 : 100, async () => (await relayOutbox(pool, this.s.channels, this.s.cache)) >= 500, failed('sending live updates'));
      const jobs = every(alone ? 3000 : 500, async () => (await this.runJobs(pool)) >= 20, failed('running jobs'));
      if (alone) onWork(pool, () => (outbox.wake(), jobs.wake()));
      this.rounds.push(
        outbox, jobs,
        every(alone ? 2000 : 1000, async () => (await this.s.bookings.expireHolds(pool)) >= 200, failed('letting go of holds')),
        every(MINUTE, async () => (await this.s.bookings.closeForgotten(pool)) >= 200, failed('closing old bookings')),
        every(60 * MINUTE, async () => this.tidy(pool), failed('tidying up')),
        ...(this.s.config.SAMPLE_VENUES ? [every(60 * MINUTE, async () => keepSamplesFresh(this.s), failed('adding sample bookings'))] : []),
        every(alone ? 60_000 : 10_000, async () => {
          const { rows } = await pool.query<{ n: number }>('SELECT count(*) AS n FROM outbox');
          this.s.metrics.outbox.set({ region }, rows[0]!.n);
        }, failed('counting the outbox')),
      );
    }
    this.log.info(`worker started for ${[...this.s.dbs.regions.keys()].join(', ')}`);
  }

  async stop(): Promise<void> {
    await Promise.all(this.rounds.map((r) => r.stop()));
    this.rounds = [];
  }

  /** Takes a few jobs for two minutes. If this process dies, another one picks them up after that. */
  async runJobs(pool: pg.Pool): Promise<number> {
    const now = this.s.now();
    const { rows } = await pool.query<Job>(
      `UPDATE jobs SET run_at = $2, attempts = attempts + 1
        WHERE id IN (SELECT id FROM jobs WHERE done_at IS NULL AND run_at <= $1 ORDER BY run_at, id LIMIT 20 FOR UPDATE SKIP LOCKED)
        RETURNING id, kind, payload, attempts`,
      [new Date(now), new Date(now + 2 * MINUTE)]);
    await Promise.all(rows.map(async (job) => {
      try {
        await this.run(pool, job);
        await pool.query('UPDATE jobs SET done_at = now(), last_error = NULL WHERE id = $1 AND done_at IS NULL', [job.id]);
        this.s.metrics.jobs.inc({ kind: job.kind, result: 'done' });
      } catch (error) {
        const later = error instanceof Later;
        // Money jobs are never given up. They come back ever more slowly, and the metric below rings a bell.
        const wait = later ? (error as Later).wait : Math.min(60 * MINUTE, 2 ** Math.min(job.attempts, 12) * 1000);
        const over = error instanceof Undeliverable || job.attempts >= (TRIES[job.kind] ?? Infinity);
        await pool.query('UPDATE jobs SET run_at = $2, last_error = $3, attempts = attempts - $4, done_at = CASE WHEN $5 THEN now() END WHERE id = $1',
          [job.id, new Date(this.s.now() + wait), String((error as Error).message).slice(0, 500), later ? 1 : 0, over]);
        this.s.metrics.jobs.inc({ kind: job.kind, result: later ? 'later' : over ? 'given_up' : 'failed' });
        if (!later) this.log.error(error, `job ${job.id} (${job.kind}) failed, try ${job.attempts}`);
      }
    }));
    return rows.length;
  }

  private async run(pool: pg.Pool, job: Job): Promise<void> {
    switch (job.kind) {
      case 'refund': {
        const { provider, key, ...of } = job.payload as { provider: string; key: string; ref: string; amount: number; reservationId: string };
        // Paid while payments were still pretended or tested: there is nothing to send back.
        return provider === this.s.payments.name ? this.s.payments.refund(of, key) : undefined;
      }
      case 'refund_failed': {
        const { reservationId, amount, ref } = job.payload as { reservationId: string; amount: number; ref: string };
        const to = this.s.config.OPERATOR_EMAIL;
        if (to === NOBODY) throw new Undeliverable(`Refund ${ref} for ${reservationId} came back, and OPERATOR_EMAIL is empty, so nobody hears about it`);
        const r = await this.s.bookings.byId(reservationId);
        const guest = r.guestId ? await this.s.users.byId(r.guestId).catch(() => null) : null;
        return this.mailer.send({ to, ...refundFailedMail(r, amount, guest, this.sender), key: ref });
      }
      case 'chase': {
        const { provider, ref, reservationId } = job.payload as { provider: string; ref: string; reservationId: string };
        if (provider !== this.s.payments.name || await this.s.bookings.chase(reservationId, ref)) return;
        throw new Later('The guest is still at the bank', 20_000);
      }
      case 'transfer': return this.transfer(pool, job);
      case 'remind': return this.s.bookings.remind(job.payload.reservationId as string, job.payload.startsAt as string | undefined);
      case 'notify': return this.mail(job.payload as { userId: string; notice: Notice });
      case 'push': return 'offer' in job.payload ? this.pushOffer(job.payload as { userIds: string[]; offer: { venueId: string; name: string; title: string } }) : this.push(job.payload as { userId: string; notice: Notice });
      case 'news': {
        const { reservationId, what } = job.payload as { reservationId: string; what: News };
        const r = await this.s.bookings.byId(reservationId);
        const staff = await this.s.partners.staffOf(r.venueId);
        const soon = what === 'late' || what === 'arrived';
        await this.s.push.tell(staff, 'venue', newsFor(what, r, await this.s.market(r.venue.marketId)), { ttl: soon ? 1800 : 86_400, urgent: soon });
        return;
      }
      case 'offer': {
        const wait = await this.s.saved.tell(pool, job.id, job.payload.venueId as string);
        if (wait !== null) throw new Later('They have heard from this place today', wait);
        return;
      }
      case 'new_venue': {
        const to = this.s.config.OPERATOR_EMAIL;
        const venue = (await this.s.partners.waiting()).find((v) => v.id === job.payload.venueId);
        if (to === NOBODY || !venue) return;
        return this.mailer.send({ to, ...newVenueMail(venue, this.sender), key: `${venue.id}-${job.id}` });
      }
      case 'verdict': {
        const { venueId, verdict, reason } = job.payload as { venueId: string; verdict: 'approve' | 'decline'; reason: string };
        const mail = verdictMail((await this.s.venues.get(venueId)).name, verdict, reason, this.sender);
        const sent = await Promise.allSettled((await this.s.partners.ownersOf(venueId)).map((owner, i) => this.mailer.send({ to: owner.email, ...mail, key: `${venueId}-${job.id}-${i}` })));
        return allOf(sent);
      }
      case 'report': {
        const to = this.s.config.OPERATOR_EMAIL;
        const venue = (await this.s.reports.open()).find((v) => v.id === job.payload.venueId && v.reports.length);
        if (to === NOBODY || !venue) return;
        return this.mailer.send({ to, ...reportMail(venue, this.sender), key: `${venue.id}-${job.id}` });
      }
      case 'judged': {
        const { venueId, verdict, reason, to } = job.payload as { venueId: string; verdict: ReportVerdict; reason: string; to: string[] };
        const { name } = await this.s.venues.get(venueId);
        const owners = verdict === 'fine' ? [] : (await this.s.partners.ownersOf(venueId)).map((o) => o.email);
        return allOf(await Promise.allSettled([
          ...to.map((email) => this.mailer.send({ to: email, ...answerMail(name, verdict, this.sender), key: `${venueId}-${job.id}-${email}` })),
          ...owners.map((email) => this.mailer.send({ to: email, ...offlineMail(name, verdict === 'offline', reason, this.sender), key: `${venueId}-${job.id}-owner-${email}` })),
        ]));
      }
    }
  }

  private get sender(): Sender {
    return senderOf(this.s.config);
  }

  private async transfer(pool: pg.Pool, job: Job): Promise<void> {
    const { venueId, amount, currency, reservationId, key } = job.payload as { venueId: string; amount: number; currency: string; reservationId: string; key: string };
    // A deposit from the time when payments were still pretended or tested never becomes real money.
    const { rows: paid } = await pool.query<{ ref: string; rest: number }>(
      'SELECT provider_ref AS ref, amount - refunded AS rest FROM payments WHERE reservation_id = $1 AND provider = $2', [reservationId, this.s.payments.name]);
    if (paid.length) {
      const { rows } = await pool.query<{ payout_account: string | null }>('SELECT payout_account FROM venues WHERE id = $1', [venueId]);
      const account = accountFor(this.s.payments, rows[0]?.payout_account);
      if (!account || !(await this.s.payments.canReceive(account))) throw new Later('The venue has not finished entering its bank details');
      // Somebody who paid twice got one of the two back. The venue's share comes out of the other.
      const from = paid.find((p) => p.rest >= amount);
      if (!from) throw new Error(`No payment for ${reservationId} has ${amount} left`);
      await this.s.payments.transfer({ account, amount, currency, payment: from.ref }, key);
    }
    await transaction(pool, async (db) => {
      // Both or neither: the job is done and the books say so.
      const { rowCount } = await db.query('UPDATE jobs SET done_at = now(), last_error = NULL WHERE id = $1 AND done_at IS NULL', [job.id]);
      if (rowCount) db.post({ id: reservationId, currency }, 'paid out', [[`venue:${venueId}`, amount], ['processor', -amount]]);
    });
  }

  private async mail({ userId, notice }: { userId: string; notice: Notice }): Promise<void> {
    if (!notice.reservationId) return;
    const user = await this.s.users.byId(userId).catch((e: unknown) => {
      if (e instanceof SentoError) return null; // the account has been deleted since
      throw e;
    });
    if (!user) return;
    const r = await this.s.bookings.byId(notice.reservationId);
    const mail = mailFor(notice.kind, r, await this.s.market(r.venue.marketId), this.sender, this.s.now());
    if (mail) await this.mailer.send({ to: user.email, ...mail, key: notice.id });
  }

  /** To many people at once. When one phone cannot be reached and all of it is tried again, the others get the same message in the same place, without a sound. */
  private async pushOffer({ userIds, offer: { venueId, name, title } }: { userIds: string[]; offer: { venueId: string; name: string; title: string } }): Promise<void> {
    await this.s.push.tell(userIds, 'guest', { title: `New at ${name}`, body: title, path: `/venue/${venueId}`, tag: `${venueId}-offer` }, { ttl: 12 * 3600, urgent: false });
  }

  private async push({ userId, notice }: { userId: string; notice: Notice }): Promise<void> {
    if (!notice.reservationId) return;
    const [r, now] = [await this.s.bookings.byId(notice.reservationId), this.s.now()];
    const letter = letterFor(notice.kind, r, await this.s.market(r.venue.marketId), this.sender, now);
    // A table that is held for ten minutes is no news after eleven, and a reminder none after the evening.
    const until = notice.kind === 'table_opened' ? Date.parse(r.holdExpiresAt ?? notice.at) : notice.kind === 'reminder' ? Date.parse(r.startsAt) : Date.parse(notice.at) + 3 * 1440 * MINUTE;
    if (!letter || until <= now) return;
    await this.s.push.tell([userId], 'guest', {
      title: letter.subject, body: letter.peek, path: `/${notice.kind === 'table_opened' ? 'checkout' : 'booking'}/${r.id}`, tag: `${r.id}-${notice.kind}`,
    }, { ttl: (until - now) / 1000, urgent: ['table_opened', 'reminder', 'called_off', 'moved'].includes(notice.kind) });
  }

  async tidy(pool: pg.Pool): Promise<void> {
    await pool.query(`DELETE FROM idempotency WHERE created_at < now() - interval '1 day'`);
    await pool.query(`DELETE FROM jobs WHERE done_at < now() - interval '30 days'`);
    await pool.query('DELETE FROM notices WHERE created_at < now() - make_interval(days => $1)', [KEEP_DAYS.notices]);
    await pool.query('DELETE FROM waitlist WHERE business_date < $1', [businessDate(this.s.now() - 2 * 86_400_000, 'UTC')]);
    // Friends' names and diets were for one evening. A month later nobody needs them.
    await pool.query(`UPDATE reservations SET guests = '[]', invite = NULL WHERE invite IS NOT NULL AND starts_at < now() - make_interval(days => $1)`, [KEEP_DAYS.friends]);
    // Somebody who booked by phone never had anything to do with us. The venue needs their name for that evening, and after that nobody does.
    await pool.query(`UPDATE reservations SET guest_name = '', guest_phone = NULL, note = '' WHERE source = 'phone' AND guest_name || note || COALESCE(guest_phone, '') <> '' AND starts_at < now() - make_interval(days => $1)`, [KEEP_DAYS.friends]);
    await pool.query('DELETE FROM reports WHERE done_at < now() - make_interval(days => $1)', [KEEP_DAYS.reports]);
    await this.s.photos.tidy(pool);
    await this.s.dbs.directory.query('DELETE FROM refresh_tokens WHERE expires_at < now()');
    await this.s.dbs.directory.query(`DELETE FROM email_codes WHERE created_at < now() - interval '1 day'`);
    await this.s.dbs.directory.query('DELETE FROM password_resets WHERE expires_at < now()');
  }
}
