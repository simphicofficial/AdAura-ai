import Link from "next/link";

const links = [
  ["/organization", "Business"],
  ["/organization?tab=team", "Team"],
  ["/accounts", "Ad accounts"],
  ["/billing", "Billing"],
];

export function SettingsLinks({ active }: { active: "/accounts" | "/billing" }) {
  return (
    <nav aria-label="Workspace settings" className="mb-6 flex flex-wrap gap-x-4 border-b">
      {links.map(([href, label]) => (
        <Link key={href} href={href} aria-current={active === href ? "page" : undefined}
          className="border-b-2 border-transparent px-3 py-3 text-sm font-medium text-muted-foreground hover:text-rusty-spice aria-[current=page]:border-crimson-carrot aria-[current=page]:text-rusty-spice">
          {label}
        </Link>
      ))}
    </nav>
  );
}
