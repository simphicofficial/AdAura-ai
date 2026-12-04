"""P1 schema checks against a designated Supabase Cloud test project, as the runtime roles.

Requires ADAURA_RUN_CLOUD_TESTS=1 and the API, worker and migration database URLs. Each test
creates its own businesses and users with a random suffix and removes them afterwards.
"""

import os
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import psycopg
import pytest
from psycopg import errors, sql

from adaura.settings import CloudDatabaseUrl, Settings

pytestmark = pytest.mark.integration

TENANT_TABLES = [
    "progress_events",
    "notifications",
    "credit_ledger",
    "credit_reservations",
    "billing_periods",
    "subscriptions",
    "audit_log",
    "idempotency_keys",
    "jobs",
    "workflow_runs",
    "outbox",
    "invitations",
    "quota_usage",
    "progress_streams",
]


class DatabaseSettings(Settings):
    database_url: CloudDatabaseUrl | None = None
    worker_database_url: CloudDatabaseUrl | None = None
    migration_database_url: CloudDatabaseUrl | None = None


@dataclass(frozen=True)
class Urls:
    api: str
    worker: str
    migration: str


@dataclass(frozen=True)
class World:
    suffix: str
    business_a: UUID
    business_b: UUID
    owner: UUID  # Owner of A and B
    member: UUID  # Editor in A, Viewer in B
    outsider: UUID  # Viewer in B only
    started: datetime

    def clerk(self, name: str) -> str:
        return f"{name}_{self.suffix}"


@pytest.fixture(scope="module")
def urls() -> Urls:
    if os.getenv("ADAURA_RUN_CLOUD_TESTS") != "1":
        pytest.skip("Set ADAURA_RUN_CLOUD_TESTS=1 for a designated Supabase Cloud test project.")
    settings = DatabaseSettings()
    values = (
        settings.database_url,
        settings.worker_database_url,
        settings.migration_database_url,
    )
    if any(value is None for value in values):
        pytest.fail(
            "Set ADAURA_DATABASE_URL, ADAURA_WORKER_DATABASE_URL and ADAURA_MIGRATION_DATABASE_URL."
        )
    api, worker, migration = (value.get_secret_value() for value in values if value)
    return Urls(api=api, worker=worker, migration=migration)


@contextmanager
def tenant(url: str, business: UUID, user: UUID | None = None) -> Iterator[psycopg.Connection]:
    """One transaction with transaction-local tenant context. Commits on success."""
    with psycopg.connect(url) as connection:
        connection.execute("select set_config('adaura.business_id', %s, true)", (str(business),))
        if user is not None:
            connection.execute("select set_config('adaura.user_id', %s, true)", (str(user),))
        yield connection


def project_membership(
    connection: psycopg.Connection,
    world_suffix: str,
    org: str,
    user: str,
    role: str,
    at: datetime,
    deleted: bool = False,
) -> UUID | None:
    row = connection.execute(
        "select adaura.project_clerk_membership(%s, %s, %s, %s, %s, %s)",
        (
            f"mem_{org}_{user}_{world_suffix}",
            f"{org}_{world_suffix}",
            f"{user}_{world_suffix}",
            role,
            at,
            deleted,
        ),
    ).fetchone()
    return row[0] if row else None


def cleanup(urls: Urls, suffix: str, businesses: list[UUID]) -> None:
    with psycopg.connect(urls.migration) as connection:
        connection.execute("select set_config('adaura.membership_source', 'clerk', true)")
        for table in TENANT_TABLES:
            connection.execute(
                sql.SQL("delete from adaura.{} where business_id = any(%s)").format(
                    sql.Identifier(table)
                ),
                (businesses,),
            )
        connection.execute(
            "delete from adaura.inbox_events where provider_event_id like %s", (f"%{suffix}",)
        )
        connection.execute(
            "delete from adaura.memberships where business_id = any(%s)", (businesses,)
        )
        connection.execute("delete from adaura.businesses where id = any(%s)", (businesses,))
        connection.execute("delete from adaura.users where clerk_user_id like %s", (f"%_{suffix}",))
        connection.execute("delete from adaura.plan_catalog where code = %s", (f"test-{suffix}",))
        connection.execute(
            "delete from adaura.operation_rates where operation = %s", (f"test.{suffix}",)
        )


@pytest.fixture
def world(urls: Urls) -> Iterator[World]:
    suffix = uuid4().hex[:12]
    started = datetime.now(UTC) - timedelta(minutes=5)
    businesses: list[UUID] = []
    try:
        with psycopg.connect(urls.worker, autocommit=True) as worker:

            def project(query: str, *args: object) -> UUID:
                row = worker.execute(query, args).fetchone()
                assert row is not None and row[0] is not None
                return UUID(str(row[0]))

            business_a = project(
                "select adaura.project_clerk_organization(%s, %s, %s)",
                f"org_a_{suffix}",
                "Business A",
                started,
            )
            businesses.append(business_a)
            business_b = project(
                "select adaura.project_clerk_organization(%s, %s, %s)",
                f"org_b_{suffix}",
                "Business B",
                started,
            )
            businesses.append(business_b)
            users = {
                name: project(
                    "select adaura.project_clerk_user(%s, %s, %s, %s)",
                    f"{name}_{suffix}",
                    f"{name}@example.test",
                    name.title(),
                    started,
                )
                for name in ("owner", "member", "outsider")
            }
            for org, user, role in [
                ("org_a", "owner", "owner"),
                ("org_a", "member", "editor"),
                ("org_b", "owner", "owner"),
                ("org_b", "member", "viewer"),
                ("org_b", "outsider", "viewer"),
            ]:
                assert project_membership(worker, suffix, org, user, role, started)
        yield World(
            suffix=suffix,
            business_a=business_a,
            business_b=business_b,
            owner=users["owner"],
            member=users["member"],
            outsider=users["outsider"],
            started=started,
        )
    finally:
        cleanup(urls, suffix, businesses)


def test_runtime_roles_cannot_bypass_row_level_security(urls: Urls) -> None:
    with psycopg.connect(urls.migration, autocommit=True) as connection:
        roles = connection.execute(
            """select rolname, rolsuper or rolbypassrls from pg_roles
               where rolname in ('adaura_api', 'adaura_worker')"""
        ).fetchall()
        exposed = connection.execute(
            """select rolname from pg_roles
               where rolname in ('anon', 'authenticated', 'service_role')
                 and has_schema_privilege(rolname, 'adaura', 'usage')"""
        ).fetchall()
    assert sorted(roles) == [("adaura_api", False), ("adaura_worker", False)]
    assert exposed == []


# Postgres grants EXECUTE to PUBLIC by default and a per-schema default-privilege revoke
# cannot remove it, so every migration must revoke explicitly. Regression for the relay
# functions that adaura_api could once call.
EXPECTED_FUNCTION_ACCESS = {
    "claim_outbox": {"adaura_worker"},
    "mark_outbox_dispatched": {"adaura_worker"},
    "current_business_id": {"adaura_api", "adaura_worker"},
    "current_user_id": {"adaura_api", "adaura_worker"},
    "resolve_member": {"adaura_api", "adaura_worker"},
    "project_clerk_user": {"adaura_api", "adaura_worker"},
    "project_clerk_organization": {"adaura_api", "adaura_worker"},
    "project_clerk_membership": {"adaura_api", "adaura_worker"},
}


def test_no_public_function_execute(urls: Urls) -> None:
    with psycopg.connect(urls.migration, autocommit=True) as connection:
        public = connection.execute(
            """select p.proname from pg_proc p
               join pg_namespace n on n.oid = p.pronamespace
               cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
               where n.nspname = 'adaura' and a.grantee = 0 and a.privilege_type = 'EXECUTE'"""
        ).fetchall()
        access = connection.execute(
            """select p.proname, r.rolname from pg_proc p
               join pg_namespace n on n.oid = p.pronamespace
               cross join (values ('adaura_api'), ('adaura_worker')) r (rolname)
               where n.nspname = 'adaura'
                 and has_function_privilege(r.rolname, p.oid, 'EXECUTE')"""
        ).fetchall()
    assert public == []
    granted: dict[str, set[str]] = {}
    for name, role in access:
        granted.setdefault(name, set()).add(role)
    assert granted == EXPECTED_FUNCTION_ACCESS


def test_member_resolution_follows_the_latest_membership_event(urls: Urls, world: World) -> None:
    def resolve(org: str) -> list[tuple[UUID, str]]:
        with psycopg.connect(urls.api, autocommit=True) as api:
            return api.execute(
                "select business_id, role::text from adaura.resolve_member(%s, %s)",
                (world.clerk("member"), world.clerk(org)),
            ).fetchall()

    assert resolve("org_a") == [(world.business_a, "editor")]
    assert resolve("org_b") == [(world.business_b, "viewer")]

    with psycopg.connect(urls.worker, autocommit=True) as worker:
        later = world.started + timedelta(minutes=2)
        project_membership(worker, world.suffix, "org_b", "member", "viewer", later, deleted=True)
        stale = world.started + timedelta(minutes=1)
        project_membership(worker, world.suffix, "org_b", "member", "editor", stale)

    assert resolve("org_b") == []
    assert resolve("org_a") == [(world.business_a, "editor")]


def test_tenant_context_isolates_rows(urls: Urls, world: World) -> None:
    with tenant(urls.api, world.business_a) as api:
        businesses = api.execute("select id from adaura.businesses").fetchall()
        memberships = api.execute("select business_id from adaura.memberships").fetchall()
        visible_users = {row[0] for row in api.execute("select id from adaura.users").fetchall()}
        other = api.execute(
            "select count(*) from adaura.memberships where business_id = %s",
            (world.business_b,),
        ).fetchone()
        quotas = api.execute(
            "select business_id, campaign_slots_used from adaura.quota_usage"
        ).fetchall()
    assert businesses == [(world.business_a,)]
    assert memberships == [(world.business_a,), (world.business_a,)]
    assert visible_users == {world.owner, world.member}
    assert other == (0,)
    assert quotas == [(world.business_a, 0)]

    with psycopg.connect(urls.api, autocommit=True) as api:
        assert api.execute("select count(*) from adaura.memberships").fetchone() == (0,)

    with pytest.raises(errors.InsufficientPrivilege):
        with tenant(urls.api, world.business_a) as api:
            api.execute(
                """insert into adaura.audit_log (business_id, action, target_type)
                   values (%s, 'test', 'business')""",
                (world.business_b,),
            )


def test_last_owner_is_protected_for_app_managed_changes(urls: Urls, world: World) -> None:
    demote = """update adaura.memberships set role = %s
                where business_id = %s and user_id = %s"""
    with pytest.raises(errors.CheckViolation):
        with psycopg.connect(urls.migration) as migration:
            migration.execute(demote, ("editor", world.business_a, world.owner))

    with psycopg.connect(urls.migration) as migration:
        migration.execute(demote, ("owner", world.business_a, world.member))
        migration.execute(demote, ("editor", world.business_a, world.owner))

    # Clerk is authoritative. Its projection is reconciled even when it removes the last Owner.
    with psycopg.connect(urls.worker, autocommit=True) as worker:
        later = world.started + timedelta(minutes=3)
        project_membership(worker, world.suffix, "org_b", "owner", "viewer", later)
    with tenant(urls.api, world.business_b) as api:
        owners = api.execute(
            "select count(*) from adaura.memberships where role = 'owner'"
        ).fetchone()
    assert owners == (0,)


def test_progress_events_are_sequenced_per_business(urls: Urls, world: World) -> None:
    insert = """insert into adaura.progress_events (business_id, event_type)
                values (%s, 'test') returning sequence"""
    for business, count in [(world.business_a, 3), (world.business_b, 2)]:
        with tenant(urls.worker, business) as worker:
            sequences = [worker.execute(insert, (business,)).fetchone() for _ in range(count)]
        assert sequences == [(number,) for number in range(1, count + 1)]


def test_audit_and_ledger_are_append_only(urls: Urls, world: World) -> None:
    grant = """insert into adaura.credit_ledger
               (business_id, bucket, entry_type, amount, source_key)
               values (%s, 'top_up', 'grant', 50, %s)"""
    with tenant(urls.api, world.business_a, world.owner) as api:
        api.execute(
            """insert into adaura.audit_log (business_id, actor_user_id, action, target_type)
               values (%s, %s, 'test', 'business')""",
            (world.business_a, world.owner),
        )
        api.execute(grant, (world.business_a, f"txn_{world.suffix}"))

    with pytest.raises(errors.UniqueViolation):
        with tenant(urls.api, world.business_a) as api:
            api.execute(grant, (world.business_a, f"txn_{world.suffix}"))
    for statement in [
        "update adaura.audit_log set action = 'changed'",
        "delete from adaura.audit_log",
        "update adaura.credit_ledger set amount = 500",
        "delete from adaura.credit_ledger",
    ]:
        with pytest.raises(errors.InsufficientPrivilege):
            with tenant(urls.api, world.business_a) as api:
                api.execute(statement)


def test_inbox_keeps_one_row_per_provider_event(urls: Urls, world: World) -> None:
    event_id = f"evt_{world.suffix}"
    with psycopg.connect(urls.api, autocommit=True) as api:
        for _ in range(2):
            # No conflict target, as in adapters/clerk_inbox.py: the API role cannot read
            # (provider, provider_event_id), so naming them fails with permission denied.
            api.execute(
                """insert into adaura.inbox_events
                       (provider, provider_event_id, event_type, payload)
                   values ('clerk', %s, 'user.created', '{}')
                   on conflict do nothing""",
                (event_id,),
            )
        with pytest.raises(errors.InsufficientPrivilege):
            api.execute("select count(*) from adaura.inbox_events")
    with psycopg.connect(urls.worker, autocommit=True) as worker:
        count = worker.execute(
            "select count(*) from adaura.inbox_events where provider_event_id = %s", (event_id,)
        ).fetchone()
    assert count == (1,)


def test_outbox_claims_are_exclusive(urls: Urls, world: World) -> None:
    with tenant(urls.worker, world.business_a) as worker:
        worker.execute(
            """insert into adaura.outbox (business_id, operation_key, pool, task_name)
               values (%s, %s, 'interactive', 'adaura.test')""",
            (world.business_a, f"test:{world.suffix}"),
        )
    claim = "select id, operation_key from adaura.claim_outbox(500)"
    with psycopg.connect(urls.worker) as first, psycopg.connect(urls.worker) as second:
        first_keys = {row[1]: row[0] for row in first.execute(claim).fetchall()}
        second_keys = {row[1] for row in second.execute(claim).fetchall()}
        assert f"test:{world.suffix}" in first_keys
        assert f"test:{world.suffix}" not in second_keys
        first.commit()
        second.commit()
        assert f"test:{world.suffix}" not in {row[1] for row in second.execute(claim).fetchall()}
        ours = [first_keys[f"test:{world.suffix}"]]
        dispatched = first.execute("select adaura.mark_outbox_dispatched(%s)", (ours,))
        assert dispatched.fetchone() == (1,)
        again = first.execute("select adaura.mark_outbox_dispatched(%s)", (ours,))
        assert again.fetchone() == (0,)


def test_credit_balances_use_the_latest_paid_period(urls: Urls, world: World) -> None:
    with psycopg.connect(urls.migration) as migration:
        plan = migration.execute(
            """insert into adaura.plan_catalog
               (code, version, kind, name, paddle_price_id, monthly_credits,
                campaign_slots, connected_accounts, tier_rank, active)
               values (%s, 1, 'subscription', 'Test', %s, 100, 3, 1, 1, false)
               returning id""",
            (f"test-{world.suffix}", f"pri_{world.suffix}"),
        ).fetchone()
        rate = migration.execute(
            "insert into adaura.operation_rates (operation, version, credits) "
            "values (%s, 1, 30) returning id",
            (f"test.{world.suffix}",),
        ).fetchone()
    assert plan and rate
    now = datetime.now(UTC)
    with tenant(urls.worker, world.business_a) as worker:
        subscription = worker.execute(
            """insert into adaura.subscriptions (business_id, paddle_subscription_id,
                   paddle_customer_id, plan_id, status, provider_updated_at)
               values (%s, %s, %s, %s, 'active', now()) returning id""",
            (world.business_a, f"sub_{world.suffix}", f"ctm_{world.suffix}", plan[0]),
        ).fetchone()
        assert subscription
        period = worker.execute(
            """insert into adaura.billing_periods (business_id, subscription_id, plan_id,
                   paddle_transaction_id, period_start, period_end, monthly_credits)
               values (%s, %s, %s, %s, %s, %s, 100) returning id""",
            (
                world.business_a,
                subscription[0],
                plan[0],
                f"txn_period_{world.suffix}",
                now - timedelta(days=1),
                now + timedelta(days=29),
            ),
        ).fetchone()
        assert period
        reservation = worker.execute(
            """insert into adaura.credit_reservations (business_id, operation_key, rate_id,
                   quoted_credits, monthly_held, billing_period_id)
               values (%s, %s, %s, 30, 30, %s) returning id""",
            (world.business_a, f"op_{world.suffix}", rate[0], period[0]),
        ).fetchone()
        assert reservation
        ledger = """insert into adaura.credit_ledger (business_id, bucket, entry_type, amount,
                        source_key, billing_period_id, reservation_id)
                    values (%s, %s, %s, %s, %s, %s, %s)"""
        worker.execute(
            ledger,
            (world.business_a, "monthly", "grant", 100, str(period[0]), period[0], None),
        )
        worker.execute(
            ledger,
            (world.business_a, "top_up", "grant", 50, f"txn_topup_{world.suffix}", None, None),
        )
        worker.execute(
            ledger,
            (
                world.business_a,
                "monthly",
                "hold",
                -30,
                f"op_{world.suffix}",
                period[0],
                reservation[0],
            ),
        )

    balance = "select business_id, monthly_available, top_up_available from adaura.credit_balances"
    with tenant(urls.api, world.business_a) as api:
        assert api.execute(balance).fetchall() == [(world.business_a, 70, 50)]
    with tenant(urls.api, world.business_b) as api:
        assert api.execute(balance).fetchall() == [(world.business_b, 0, 0)]


def test_idempotency_keys_are_unique_per_member_and_command(urls: Urls, world: World) -> None:
    insert = """insert into adaura.idempotency_keys
                (business_id, user_id, command, idempotency_key, request_hash)
                values (%s, %s, 'campaign.create', 'key-1', 'hash')"""
    with tenant(urls.api, world.business_a, world.owner) as api:
        api.execute(insert, (world.business_a, world.owner))
    with pytest.raises(errors.UniqueViolation):
        with tenant(urls.api, world.business_a, world.owner) as api:
            api.execute(insert, (world.business_a, world.owner))
    with pytest.raises(errors.ForeignKeyViolation):
        with tenant(urls.api, world.business_a, world.outsider) as api:
            api.execute(insert, (world.business_a, world.outsider))


def test_members_see_only_their_own_notifications(urls: Urls, world: World) -> None:
    with tenant(urls.worker, world.business_a) as worker:
        worker.execute(
            """insert into adaura.notifications (business_id, recipient_user_id, kind, title)
               values (%s, %s, 'job.completed', 'Visuals ready')""",
            (world.business_a, world.member),
        )
    unread = "select count(*) from adaura.notifications where read_at is null"
    with tenant(urls.api, world.business_a, world.owner) as api:
        assert api.execute(unread).fetchone() == (0,)
    with tenant(urls.api, world.business_a, world.member) as api:
        assert api.execute(unread).fetchone() == (1,)
        api.execute("update adaura.notifications set read_at = now()")
    with tenant(urls.api, world.business_a, world.member) as api:
        assert api.execute(unread).fetchone() == (0,)
