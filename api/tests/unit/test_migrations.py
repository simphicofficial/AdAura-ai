import re
from pathlib import Path

MIGRATIONS = Path(__file__).resolve().parents[2] / "supabase" / "migrations"

# Versions recorded in supabase_migrations.schema_migrations on the AdAura test project.
APPLIED_CLOUD_VERSIONS = [
    "20261204082013",
    "20261204082053",
    "20261204082129",
    "20261204082203",
    "20261204082627",
    # Applied to the AdAura cloud project on 2026-12-04 (brand_foundation).
    "20261204182917",
    # Applied to the AdAura cloud project on 2026-12-05 (brand_references).
    "20261204211332",
    "20261204213743",
    # P1b platform core, applied 2026-12-05.
    "20261205110856",
    "20261205110939",
    "20261205115359",
    # P2.1 campaign records, applied 2026-12-05.
    "20261205134622",
    # P2.2 occasions, applied 2026-12-05.
    "20261205154923",
    # P2.3 planning, G1 and checkpoints, applied 2026-12-05.
    "20261205161837",
    # P3.1 product images and creative inputs, applied 2026-12-06.
    "20261206184245",
    # P3.2 models, fittings and AI usage, applied 2026-12-06 (UTC).
    "20261206210748",
    # P3.3 creative generation, applied 2026-12-07.
    "20261207062722",
    # P3.4 item operations (studio actions), applied 2026-12-08.
    "20261208114417",
    # P3.4 reviews, selection and G2 (content_review), applied 2026-12-08 (UTC).
    "20261208181619",
    # P6 Paddle sandbox billing (D52), applied 2026-12-15 (UTC).
    "20261215190553",
    # Sandbox catalog version 2 with real Paddle price IDs (D52), applied 2026-12-16 (UTC).
    "20261216122821",
    # Upgrade grants once per period and monthly credits ending with the plan (D52), applied
    # 2026-12-21 (UTC).
    "20261221202558",
    "20261224222702",
    # Occasion emails: choices, deliveries and blocked addresses (D56), applied 2026-12-26 (UTC).
    "20261226143941",
    # A page with too little text is its own failure reason (D57), applied 2026-12-26 (UTC).
    "20261226212712",
    # What a brief asks of its plan (D63) and the page an ad opens (D64), applied to the test
    # project 2026-12-28 (UTC).
    "20261228182527",
    "20261228183248",
    # Deleting a campaign and the plan limit (D66), applied to the test project 2026-12-28 (UTC).
    "20261228185610",
]


def test_migration_files_match_cloud_history_order() -> None:
    files = sorted(path.name for path in MIGRATIONS.glob("*.sql"))
    assert all(re.fullmatch(r"\d{14}_[a-z_]+\.sql", name) for name in files), files
    assert [name[:14] for name in files] == APPLIED_CLOUD_VERSIONS
