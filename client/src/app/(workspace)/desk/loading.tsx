/** Shown while the desk waits for /v1/me and /v1/members. */
export default function DeskLoading() {
  return (
    <section className="card notice" role="status" aria-live="polite">
      <h2>Loading your workspace…</h2>
      <p>Checking your business and role.</p>
    </section>
  );
}
