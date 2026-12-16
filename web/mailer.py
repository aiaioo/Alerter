"""Outgoing email through Postmark's HTTPS API (DigitalOcean blocks SMTP ports),
as Medical Safety sends it. The domain must be verified in Postmark.

Without POSTMARK_TOKEN nothing is sent; in local use the message is logged, link
and all. Sending is on a background thread, so it never holds up a request and
the time taken doesn't reveal whether an account exists."""

import json
import logging
import os
import threading
import urllib.request

log = logging.getLogger(__name__)

POSTMARK_URL = "https://api.postmarkapp.com/email"
SITE_NAME = "Goal Shepherd"
DOMAINS = ("goalshepherd.com", "goalshepherd.in", "minclutter.com")  # The first is the main one.
SENDER = "noreply@goalshepherd.com"


def base_url(host: str) -> str:
    """For links in an email. The Host header can be forged, so it is echoed
    back only for local use: otherwise a reset link could be made to point at
    someone else's site."""
    name = host.split(":")[0].lower()
    if name in {"localhost", "127.0.0.1"}:
        return f"http://{host}"
    name = name.removeprefix("www.")
    return f"https://{name if name in DOMAINS else DOMAINS[0]}"


def send_email(to: str, subject: str, text: str, html: str | None = None, reply_to: str | None = None,
               wait: bool = False) -> None:
    """With wait=True the message is sent before returning, for commands that exit straight after."""
    token = os.environ.get("POSTMARK_TOKEN")
    if not token:
        if os.environ.get("COOKIE_SECURE") == "1":  # Production: keep links out of the logs.
            log.error("POSTMARK_TOKEN is not set, so %r was not sent", subject)
        else:
            log.warning("POSTMARK_TOKEN is not set; not sending. To: %s Subject: %s\n%s", to, subject, text)
        return
    payload = {"From": f"{SITE_NAME} <{SENDER}>", "To": to, "Subject": subject, "TextBody": text,
               "MessageStream": "outbound"}
    if html:
        payload["HtmlBody"] = html
    if reply_to:
        payload["ReplyTo"] = reply_to
    if wait:
        _deliver(token, payload)
        return
    threading.Thread(target=_deliver, args=(token, payload), daemon=True).start()


def _deliver(token: str, payload: dict) -> None:
    request = urllib.request.Request(POSTMARK_URL, data=json.dumps(payload).encode(), method="POST", headers={
        "Accept": "application/json", "Content-Type": "application/json", "X-Postmark-Server-Token": token})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            response.read()
    except Exception:
        log.exception("Could not send %r", payload["Subject"])
