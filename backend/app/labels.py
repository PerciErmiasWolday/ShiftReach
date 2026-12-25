"""How routes and stop names are shown and searched."""


def route_badge(
    route_type: int, short_name: str, long_name: str, color: str, text_color: str
) -> dict[str, str]:
    is_bus = route_type == 3
    return {
        "label": short_name if is_bus and short_name else long_name or short_name,
        "name": long_name,
        "mode": "bus" if is_bus else "train",
        "color": f"#{color}",
        "text_color": f"#{text_color}",
    }


def search_words(text: str) -> str:
    """Lower-case, punctuation to spaces, with a leading space so ' tok' matches word starts.

    Apostrophes vanish instead, so "ohare" finds O'Hare.
    """
    text = text.replace("'", "").replace("\u2019", "")
    return " " + " ".join("".join(c if c.isalnum() else " " for c in text.lower()).split())
