-- Billing health check (D52). Read-only: it changes nothing. Every row it returns is a problem
-- to look at; no rows means billing is consistent. Run it against a project after any billing
-- change, after a release that touches billing, and when the "billing-inbox" alert fires:
--   Supabase connector execute_sql, or psql as an operator role, on the chosen project.
-- It reads across businesses, so it needs a role that bypasses RLS (never adaura_api or
-- adaura_worker). The `detail` column names ids only, never payloads or personal data.

-- 1. A bucket below zero: something spent credits that were not there.
select 'negative_balance' as problem, business_id::text as subject,
       format('monthly %s, top_up %s', monthly_available, top_up_available) as detail
from adaura.credit_balances
where monthly_available < 0 or top_up_available < 0

union all
-- 2. A hold older than an hour: a job died without settling (reconcile_holds runs every 5 min).
select 'stale_hold', r.business_id::text,
       format('reservation %s held since %s', r.id, r.created_at)
from adaura.credit_reservations r
where r.status = 'held' and r.created_at < now() - interval '1 hour'

union all
-- 3. More than one open subscription for a business (D52 allows one).
select 'two_open_subscriptions', s.business_id::text,
       string_agg(s.paddle_subscription_id, ', ' order by s.created_at)
from adaura.subscriptions s
where s.status <> 'canceled'
group by s.business_id
having count(*) > 1

union all
-- 4. A paid period without exactly one base grant of its plan's credits.
select 'period_grant', p.business_id::text,
       format('period %s has %s base grants', p.id, count(l.id))
from adaura.billing_periods p
left join adaura.credit_ledger l
  on l.billing_period_id = p.id and l.bucket = 'monthly' and l.entry_type = 'grant'
 and l.source_key = 'period:' || p.paddle_transaction_id and l.amount = p.monthly_credits
group by p.id, p.business_id
having count(l.id) <> 1

union all
-- 5. A period granted more than the largest plan allows (an upgrade granted twice).
select 'period_over_granted', p.business_id::text,
       format('period %s granted %s', p.id, sum(l.amount))
from adaura.billing_periods p
join adaura.credit_ledger l
  on l.billing_period_id = p.id and l.bucket = 'monthly' and l.entry_type = 'grant'
group by p.id, p.business_id
having sum(l.amount) > (select max(monthly_credits) from adaura.plan_catalog
                        where kind = 'subscription')

union all
-- 6. Monthly credits still spendable after the plan ended.
select 'credits_after_cancel', b.business_id::text,
       format('%s monthly credits with no open subscription', b.monthly_available)
from adaura.credit_balances b
where b.monthly_available > 0
  and not exists (select 1 from adaura.subscriptions s
                  where s.business_id = b.business_id and s.status <> 'canceled')

union all
-- 7. A Paddle event not processed after 10 minutes (the sweep retries every 5).
select 'event_unprocessed', coalesce(e.business_id::text, '-'),
       format('%s %s received %s, %s attempts', e.event_type, e.provider_event_id,
              e.received_at, e.attempts)
from adaura.inbox_events e
where e.provider = 'paddle' and e.processed_at is null
  and e.received_at < now() - interval '10 minutes'

union all
-- 8. A Paddle event in the last 30 days that needs a person.
select 'event_' || e.outcome, coalesce(e.business_id::text, '-'),
       format('%s %s at %s', e.event_type, e.provider_event_id, e.received_at)
from adaura.inbox_events e
where e.provider = 'paddle' and e.outcome in ('failed', 'unmatched', 'conflict')
  and e.received_at > now() - interval '30 days'

order by problem, subject;
