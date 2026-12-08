"""Guided mode (FR-031): each stage of a campaign, what it needs and what to do next.

The campaign's ``stage`` drives the guide (D29): ``brief`` → ``planning`` → ``plan_review`` →
``creative_input`` → ``generating`` → ``content_review`` → ``content_approved``. Publishing is
the current step once the content is approved; its own screens come with its milestone.
"""

from dataclasses import dataclass
from typing import Literal

StageState = Literal["done", "current", "upcoming"]


@dataclass(frozen=True)
class GuideStage:
    key: str
    title: str
    explanation: str
    required_inputs: tuple[str, ...]
    state: StageState


@dataclass(frozen=True)
class Guide:
    stages: tuple[GuideStage, ...]
    next_action: str


_STAGES: tuple[tuple[str, str, str, tuple[str, ...]], ...] = (
    ("brief", "Campaign brief",
     "Name the campaign and choose its objective, product and how it is shown.",
     ("name", "objective", "product_name", "presentation_mode")),
    ("planning", "Plan",
     "AdAura drafts the audience, message, dates, posting cadence and budget split. You can "
     "add an occasion, a start date or a budget first.",
     ()),
    ("plan_review", "Approve the plan",
     "An Owner or Editor reviews the plan, edits it if needed and approves that exact version.",
     ("approval",)),
    ("creative_input", "Creative inputs",
     "Add 1 to 5 product images and mark the main one. For an on-model campaign, choose a "
     "model and accept a fitting.",
     ("product_image",)),
    ("content_review", "Approve the content",
     "Read each review, select one visual and one text, then an Owner or Editor approves "
     "exactly that pair.", ("selection", "review", "approval")),
    ("publish", "Publish",
     "The Owner confirms the Facebook Feed preview, account, budget and schedule.",
     ("meta_connection", "approval")),
)

# Where each campaign stage sits in the list above.
_POSITION = {"brief": 1, "planning": 1, "plan_review": 2, "creative_input": 3,
             "generating": 4, "content_review": 4, "content_approved": 5}

_NEXT = {
    "brief": "Generate a plan.",
    "planning": "The plan is being drafted. It appears here when it is ready.",
    "plan_review": "Review the plan, edit it if needed, then approve or ask for a new draft.",
    "creative_input": "Upload your product images and choose the main one, then generate "
                      "the visuals and text.",
    "generating": "The visuals and text are being generated. They appear here as each one "
                  "is ready.",
    "content_review": "Look through the visuals and text and their reviews. Edit or "
                      "regenerate anything, select one visual and one text, then approve "
                      "the selection.",
    "content_approved": "The content is approved. Changing a selected item or an input "
                        "withdraws the approval. Publishing comes next.",
}
# The on-model path has two more steps before content can be generated.
_NEXT_ON_MODEL = {
    "creative_input": "Upload your product images and choose the main one. Then choose a "
                      "model, generate a fitting and accept it, then generate the visuals "
                      "and text.",
}


def guide(stage: str, presentation_mode: str) -> Guide:
    current = _POSITION.get(stage, 0)
    stages = []
    for index, (key, title, explanation, inputs) in enumerate(_STAGES):
        if key == "creative_input" and presentation_mode == "on_model":
            inputs = (*inputs, "model", "fitting")
        state: StageState = ("done" if index < current else
                             "current" if index == current else "upcoming")
        stages.append(GuideStage(key, title, explanation, inputs, state))
    step = _NEXT_ON_MODEL.get(stage) if presentation_mode == "on_model" else None
    return Guide(tuple(stages), step or _NEXT.get(stage, "Continue with the current stage."))
