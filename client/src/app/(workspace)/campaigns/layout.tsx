import type { ReactNode } from "react";
import "./campaigns.css";

export default function CampaignLayout({ children }: { children: ReactNode }) {
  return <div className="campaign-workspace">{children}</div>;
}
