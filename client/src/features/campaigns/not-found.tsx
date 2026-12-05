import Link from "next/link";

/** Shown for an unknown campaign or one that belongs to another business. */
export function NotFound() {
  return (
    <section className="card notice" aria-labelledby="not-found-title">
      <h1 id="not-found-title">Campaign not found</h1>
      <p>It may belong to another business, or the link may be out of date.</p>
      <Link className="button-link" href="/desk">
        Back to Campaign desk
      </Link>
    </section>
  );
}
