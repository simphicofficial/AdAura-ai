"""Where an ad picture is taken, in words an image model can draw (FR-041, FR-043, FR-044, D60).

An image model draws what a prompt names, also when the prompt says to leave it out: a rule such
as "no other festival's decoration" put garlands and trees into pictures. So a setting is written
as what is there, and our own code chooses it. A member's own scene always comes first.

``OCCASIONS`` is keyed by the names of the shared occasion catalog (its migration); a test keeps
the two together. An occasion a business added itself gets the general sentence.
"""

STUDIO = ("in a clean studio on a plain backdrop in one calm colour that suits the outfit and the "
          "brand colour when the data sections name one, soft even light, the subject filling "
          "most of the frame")
OWN = "in the scene described in the data section named scene"
EVERYDAY = ("in a real setting of the place named in the data sections that suits the audience on "
            "an ordinary day: a sunlit courtyard, a verandah, a bright living room or a garden, "
            "tidy and lived in")
OTHER_OCCASION = ("in a real setting of the place named in the data sections, tastefully "
                  "decorated the way people there decorate for the occasion named in the data "
                  "sections")
_EID = ("a tasteful family home with warm string lights, brass lanterns, a crescent moon and "
        "stars ornament and a tray of dates and sweets")
_SALE = "a bright, modern boutique with plain walls, clean clothes rails and warm spotlights"

OCCASIONS = {
    "Ramadan begins": "a calm family home at dusk with a lit brass lantern, a crescent moon "
                      "ornament and a table set with dates and water",
    "Chand Raat": "a festive home in the evening with warm string lights, a crescent moon "
                  "ornament, glass bangles and henna on a tray",
    "Eid-ul-Fitr": _EID,
    "Eid-ul-Adha": _EID,
    "Eid Milad-un-Nabi": "a peaceful courtyard in the evening with rows of small green and white "
                         "lights",
    "New Year": "an elegant evening terrace with warm fairy lights and city lights far behind",
    "Valentine's Day": "a softly lit cafe corner with a small bunch of red roses on the table",
    "Independence Day (Bangladesh)": "a sunny veranda with plain red and green fabric bunting",
    "Pohela Boishakh": "a sunny courtyard with white alpana patterns painted on the floor, red "
                       "and white fabric and painted clay pots",
    "Independence Day (Pakistan)": "a sunny veranda with plain green and white fabric bunting",
    "Independence Day (India)": "a sunny veranda with plain saffron, white and green fabric "
                                "bunting",
    "11.11 Sale": _SALE,
    "Mother's Day": "a bright family living room with fresh flowers and a wrapped gift on the "
                    "table",
    "Black Friday / White Friday": _SALE,
    "Holi": "a sunny courtyard with brass bowls of bright coloured powder and fresh flowers, the "
            "outfit clean",
    "Diwali": "a warm home in the evening with rows of lit clay diyas, a rangoli on the floor "
              "and marigold garlands at the door",
    "Winter wedding season": "an elegant wedding venue in the evening with fresh flowers, drapes "
                             "and warm fairy lights",
    "Summer lawn season": "a green garden in bright morning light with trees and stone steps",
}


def setting(treatment: str, occasion: str | None, own_scene: bool) -> str:
    """The end of the sentence "photographed …" for one picture."""
    if treatment == "studio":
        return STUDIO
    if own_scene:
        return OWN
    if occasion is None:
        return EVERYDAY
    known = OCCASIONS.get(occasion)
    if known is None:
        return OTHER_OCCASION
    return f"in the place named in the data sections, for the occasion named there: {known}"
