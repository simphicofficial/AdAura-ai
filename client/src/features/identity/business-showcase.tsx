/* eslint-disable @next/next/no-img-element -- pre-sized WebP artwork shared with the landing page */

const roles = [
  ["Owner", "Manages the team, ad account, billing and approves spend"],
  ["Editor", "Prepares campaigns and approves plans and content"],
  ["Viewer", "Follows campaigns and results"],
];

/** The picture column of business selection: one Clerk organization is one business (D4). */
export function BusinessShowcase() {
  return (
    <aside aria-label="About business workspaces">
      <img className="account-photo" src="/landing/satchel.webp" alt="" style={{ objectPosition: "83% center" }} />
      <div />
      <div className="account-story">
        <h2>One workspace per business.</h2>
        <p>Brand, campaigns, ad account and billing stay inside the business they belong to. Invite your team and give each person a role.</p>
        <dl className="account-roles">
          {roles.map(([role, detail]) => (
            <div key={role}>
              <dt>{role}</dt>
              <dd>{detail}</dd>
            </div>
          ))}
        </dl>
      </div>
    </aside>
  );
}
