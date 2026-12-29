import { readConfig } from '../src/config.ts';
import { complete } from '../src/prepare.ts';
import { SAMPLE_DAYS, seed } from '../src/seed.ts';
import { makeServices } from '../src/services.ts';

// Adds the sample venues. The operator from the settings runs them.
const config = await complete(readConfig());
const s = makeServices(config);
const owner = config.OPERATOR_PASSWORD ? await s.users.makeOperator(config.OPERATOR_EMAIL, config.OPERATOR_PASSWORD) : null;
const done = await seed(s, { ownerId: owner?.id ?? null, ...SAMPLE_DAYS });
console.log(`Added ${done.venues} sample venues and ${done.reservations} bookings.`);
console.log(owner ? `Sign in as their owner with ${owner.email}.` : 'Nobody runs them. Set OPERATOR_PASSWORD to do it yourself.');
await s.close();
