import re

EMAIL_RE = re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", re.IGNORECASE)
PHONE_RE = re.compile(
    r"(?<!\d)(?:\+?1[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}(?!\d)"
)


def extract_contacts(text: str) -> list[dict[str, str]]:
    contacts: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for email in EMAIL_RE.findall(text or ""):
        key = ("email", email.lower())
        if key not in seen:
            seen.add(key)
            contacts.append({"type": "email", "value": email})
    for phone in PHONE_RE.findall(text or ""):
        cleaned = phone.strip()
        key = ("phone", re.sub(r"\D", "", cleaned))
        if key not in seen:
            seen.add(key)
            contacts.append({"type": "phone", "value": cleaned})
    return contacts

