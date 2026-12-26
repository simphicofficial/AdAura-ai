import { SectionCard } from "@/components/app/surface";
import { MailIcon } from "@/components/icons";
import { getAuthorizedApiClient } from "@/server/api";
import { OccasionEmailSwitch } from "./occasion-email-switch";

/** What this member is emailed about, and whether an email would really arrive (D56). */
export async function EmailChoices() {
  const found = await load();
  return (
    <SectionCard icon={MailIcon} tone="sun" title="Email me about" titleId="email-prefs-title">
      <div className="grid gap-3">
        {found ? (
          <>
            <OccasionEmailSwitch on={found.occasions && found.can_receive} disabled={!found.can_receive} />
            <p className="text-xs text-muted-foreground">{noteFor(found)}</p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Your email choice could not be loaded. Refresh the page to try again.</p>
        )}
      </div>
    </SectionCard>
  );
}

type Preferences = { can_receive: boolean; sending: boolean; address_blocked: boolean };

function noteFor({ can_receive, sending, address_blocked }: Preferences): string {
  if (!can_receive) return "These emails go to Owners and Editors, who plan campaigns.";
  if (address_blocked) return "Emails to your address came back or were marked as spam, so we stopped sending them.";
  if (!sending) return "Emails are not switched on yet. We will follow your choice as soon as they are.";
  return "Everything else stays here in AdAura, so your inbox stays quiet. Payment emails come from Paddle.";
}

async function load() {
  try {
    return (await (await getAuthorizedApiClient()).GET("/v1/email-preferences")).data;
  } catch {
    return undefined;
  }
}
