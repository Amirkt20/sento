# What it costs to grow

For one month, in euros. Without people, marketing and taxes. The big set-up on AWS from `infra/terraform`, with
the prices for Germany of 30 December 2026.

| Guests in a month | 10,000 | 100,000 | 1,000,000 | 10,000,000 |
| --- | ---: | ---: | ---: | ---: |
| Tables booked | 3,000 | 30,000 | 300,000 | 3,000,000 |
| Deposits that reach a venue | 64,000 | 640,000 | 6,400,000 | 64,000,000 |
| Servers, at least two | 2 | 2 | 2 | 6 |
| Servers, database, network, pictures, mail | 330 | 340 | 830 | 6,700 |
| Stripe, for the deposits | 850 | 8,500 | 85,000 | 850,000 |
| For one table | 0.39 | 0.29 | 0.29 | 0.29 |
| Has to be kept of each deposit to break even | 1.9% | 1.4% | 1.3% | 1.3% |

**Servers are the small part.** Taking the money is nearly all of it: €0.29 for iDEAL, and 1.5% and €0.25 for a card.
The platform pays that, also when the deposit goes back to the guest. `PLATFORM_FEE_BPS` says what it keeps of a
deposit that reaches a venue. That is 0 until somebody sets it, so until then every table costs money. 500 is 5%. With a
million guests in a month, each per cent is about €64,000.

## What it rests on

Guesses about people: three visits a month with six lists and eight rooms each, 0.3 tables booked, 2.6 people at a
table, €12 deposit a person at eight tables out of ten, 15% cancelled in time, 85% paid with iDEAL. The busiest hour of
a month has 0.8% of it, and there are three times as many servers as that hour needs.

Measured work, with `npm run load` (the last columns of its table):

| | Server | Database |
| --- | ---: | ---: |
| One list of places | 4.2 ms of a processor | 0.1 ms |
| One room | 0.2 ms | next to nothing: it comes from the cache |
| One table, from hold to paid | 3.4 ms, and 2 ms for the worker | 8.9 ms |

A booking takes 2 kB in the database (`npm run load -- --only booking --sizes`). The database is as large as it is so
that the bookings of two months fit in its memory.

The prices of the gateway, the balancer, the firewall, the mail and the traffic are rounded, and were not checked
that day. From a hundred thousand guests on they are less than a fiftieth of the total. Stripe asks nothing on top for paying the venues as long as it deals
with them itself (`fees_collector: 'stripe'` in `payments.ts`); a platform that sets their prices pays €2 for each venue
and 0.25% and €0.10 for each payout.
