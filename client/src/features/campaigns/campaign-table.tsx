import Link from "next/link";
import type { components } from "@/server/api-schema";
import { deskHref, deskTabs, nextStep, statusLabel, type DeskTab } from "./stages";

type Summary = components["schemas"]["CampaignSummary"];

type Props = {
  campaigns: Summary[];
  /** True when the business has no campaigns at all, as opposed to none matching the filters. */
  noneYet: boolean;
  tab: DeskTab;
  query: string;
  selected?: string;
  canCreate: boolean;
  nextCursor: string | null;
};

/** Campaigns at a glance (FR-092): tabs, search and one row per campaign with its next step. */
export function CampaignTable({ campaigns, noneYet, tab, query, selected, canCreate, nextCursor }: Props) {
  return (
    <section className="card campaign-register" aria-labelledby="register-title">
      <div className="register-head">
        <h2 id="register-title">Campaigns at a glance</h2>
        <form method="get" action="/desk" className="register-search" role="search">
          {tab !== "all" && <input type="hidden" name="tab" value={tab} />}
          <label htmlFor="campaign-search" className="visually-hidden">
            Search campaigns
          </label>
          <input id="campaign-search" type="search" name="q" defaultValue={query} placeholder="Search campaigns…" />
        </form>
      </div>
      <nav aria-label="Campaign filters" className="register-tabs">
        {deskTabs.map((item) => (
          <Link key={item.id} href={deskHref({ tab: item.id, q: query })} aria-current={item.id === tab ? "page" : undefined}>
            {item.label}
          </Link>
        ))}
      </nav>

      {noneYet ? (
        <div className="register-empty">
          <p>No campaigns yet.</p>
          {canCreate && (
            <Link className="button-link" href="/campaigns/new">
              Create campaign
            </Link>
          )}
        </div>
      ) : campaigns.length === 0 ? (
        <div className="register-empty">
          <p>No campaigns match these filters.</p>
          <Link className="text-link" href="/desk">
            Clear filters
          </Link>
        </div>
      ) : (
        <>
          <div className="table-scroll">
            <table className="campaign-table" aria-label="Campaigns">
              <thead>
                <tr>
                  <th scope="col">Campaign</th>
                  <th scope="col">Status</th>
                  <th scope="col">Placement</th>
                  <th scope="col">Next step</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((campaign) => {
                  const next = nextStep(campaign);
                  const current = campaign.id === selected;
                  return (
                    <tr key={campaign.id} className={current ? "selected" : undefined} aria-current={current ? "true" : undefined}>
                      <td>
                        <Link className="campaign-name" href={deskHref({ tab, q: query, campaign: campaign.id })} scroll={false}>
                          {campaign.name}
                        </Link>
                        <span className="campaign-sub">{campaign.product_name}</span>
                      </td>
                      <td>
                        <span className={`status-badge status-${campaign.status}`}>{statusLabel(campaign.status)}</span>
                      </td>
                      <td>Facebook Feed</td>
                      <td className="next-cell">
                        {next.href ? (
                          <Link className="text-link" href={next.href}>
                            {next.label}
                          </Link>
                        ) : (
                          <span className="muted">{next.label}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="register-foot">
            Showing {campaigns.length} {campaigns.length === 1 ? "campaign" : "campaigns"}
            {nextCursor && (
              <>
                {" · "}
                <Link className="text-link" href={`/desk?cursor=${encodeURIComponent(nextCursor)}`}>
                  Load more
                </Link>
              </>
            )}
          </p>
        </>
      )}
    </section>
  );
}
