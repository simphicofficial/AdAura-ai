import "./settings.css";
import Link from "next/link";

const links = [
  ["/organization", "Business"],
  ["/organization?tab=team", "Team"],
  ["/accounts", "Ad accounts"],
  ["/billing", "Billing"],
];

export function SettingsLinks({ active }: { active: "/accounts" | "/billing" }) {
  return (
    <nav aria-label="Workspace settings" className="bs-nav">
      {links.map(([href, label]) => (
        <Link key={href} href={href} aria-current={active === href ? "page" : undefined}
          className="bs-navlink">
          {label}
        </Link>
      ))}
    </nav>
  );
}
