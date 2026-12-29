import { getAuthorizedApiClient } from "@/server/api";
import { OccasionEmailSwitch } from "./occasion-email-switch";

/** What this member is emailed about, and whether an email would really arrive (D56). Part of Business settings. */
export async function EmailChoices() {
  const found = await load();
  if (!found) return <p>Your email choice could not be loaded. Refresh the page to try again.</p>;
  return <OccasionEmailSwitch on={found.occasions && found.can_receive} disabled={!found.can_receive} note={noteFor(found)} />;
}

type Preferences = { can_receive: boolean; sending: boolean; address_blocked: boolean };

function noteFor({ can_receive, sending, address_blocked }: Preferences): string {
  if (!can_receive) return "These emails go to Owners and Editors, who plan campaigns.";
  if (address_blocked) return "Emails to your address came back or were marked as spam, so we stopped sending them.";
  if (!sending) return "Emails are not switched on yet. We will follow your choice as soon as they are.";
  return "Your choice is saved when you change it. Everything else stays in your Inbox, and payment emails come from Paddle.";
}

async function load() {
  try {
    return (await (await getAuthorizedApiClient()).GET("/v1/email-preferences")).data;
  } catch {
    return undefined;
  }
}
