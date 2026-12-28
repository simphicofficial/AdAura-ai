"use client";

import { AskDialog } from "@/components/app/ask-dialog";
import { toast } from "@/components/app/toast";
import { useCampaignLocal } from "./campaign-local";

const words = {
  Paused: { verb: "Pause", text: "Scheduled posts are held until you resume.", done: "paused" },
  Scheduled: { verb: "Resume", text: "Held posts go back on the calendar.", done: "scheduled again" },
  Ended: { verb: "End", text: "Remaining posts are cancelled. This cannot be undone.", done: "ended" },
};

/** Pauses, resumes or ends a schedule kept in this browser. The API cannot do this yet (docs/agent/CONFLICTS.md). */
export function DeliveryDialog({ id, name, to, onClose }: { id: string; name: string; to: keyof typeof words; onClose: () => void }) {
  const { local, change } = useCampaignLocal(id);
  const { schedule } = local;
  const { verb, text, done } = words[to];
  function apply() {
    if (!schedule) return onClose();
    const posts = to === "Ended" ? schedule.posts.map((post) => (post.state === "Scheduled" ? { ...post, state: "Cancelled" as const } : post)) : schedule.posts;
    change({ schedule: { ...schedule, status: to, posts } });
    toast(`${name} is ${done} in this browser.`, "success");
    onClose();
  }
  return <AskDialog title={`${verb} campaign?`} description={text} submit={`${verb} campaign`} destructive={to === "Ended"} onSubmit={apply} onClose={onClose} />;
}
