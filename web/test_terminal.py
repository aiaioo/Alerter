"""Terminal time tracking, installer and all, in a temporary home folder:
createdb minclutter_test && python3 test_terminal.py"""

import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL", "dbname=minclutter_test")

from werkzeug.serving import WSGIRequestHandler, make_server

import auth
import terminal
from app import app, db

with app.app_context():
    db().execute("DROP TABLE IF EXISTS mail_optouts, meeting_invitees, meetings, terminal_tokens, terminal_spans, devices, signup_captchas, documents, email_tokens, user_sessions, users")
assert app.test_cli_runner().invoke(args=["init-db"]).exit_code == 0
with app.app_context():
    user = auth.User.register("tess@example.com", "long enough")
    token = auth.create_terminal_token(user.id)
    session = auth.create_session(user.id)


def stored():
    with app.app_context():
        return db().execute("SELECT url, start_at, end_at FROM terminal_spans ORDER BY url, start_at").fetchall()


def clear():
    with app.app_context():
        db().execute("DELETE FROM terminal_spans")
    if "home" in globals():
        (home / ".goalshepherd" / "sent").unlink(missing_ok=True)  # so that the next record is sent at once


def until(check, seconds=10):
    end = time.time() + seconds
    while not check():
        assert time.time() < end, f"timed out; stored: {stored()}"
        time.sleep(0.1)


# ---- The endpoint. ----
client = app.test_client()
bearer = {"Authorization": f"Bearer {token}"}
send = lambda text, **kw: client.post("/api/terminal", data=text, content_type="text/plain", headers=kw.get("headers", bearer))
assert send("", headers={}).status_code == 401
assert send("", headers={"Authorization": f"Bearer {session}"}).status_code == 401  # A sign-in isn't a terminal token,
for path in ("/api/data", "/api/terminal"):
    assert client.get(path, headers=bearer).status_code == 401  # and a terminal token can't read anything.
assert client.post("/api/token", json={}, headers=bearer).status_code == 401
now = int(time.time())
url = "https://github.com/me/proj"
assert send(f"{now - 3000} {now - 2990} {url}\n{now - 2500} {now - 2400} {url}\n{now - 100} {now - 90} {url}\nnonsense\n"
            f"{now} {now - 1} {url}\n{now - 9} {now} http://plain.example\n{now - 9} {now} https://me:secret@host/x\n").status_code == 200
assert stored() == [(url, now - 3000, now - 2400), (url, now - 100, now - 90)]  # close ones joined, bad lines left out
assert send(f"{now - 2000} {now - 1990} {url}").status_code == 200  # arriving late, it joins the earlier stretch
assert stored() == [(url, now - 3000, now - 1990), (url, now - 100, now - 90)]
clear()
send(f"{now - 80000} {now} {url}")
assert stored() == [(url, now - 80000, now - 80000 + terminal.LONGEST)]
client.set_cookie(auth.SESSION_COOKIE, session)
assert client.get("/api/terminal").json["spans"] == [{"url": url, "start": (now - 80000) * 1000, "end": (now - 80000 + terminal.LONGEST) * 1000}]
clear()


# A connection is listed only once its command has been run; one never run stops working after a day.
with app.app_context():
    unrun = auth.create_terminal_token(user.id)
    assert len(terminal.connected(user.id)) == 1  # the one used above
    db().execute("UPDATE terminal_tokens SET created_at = now() - interval '2 days'")
assert send("", headers={"Authorization": f"Bearer {unrun}"}).status_code == 401
assert send("").status_code == 200  # one that has been used carries on
with app.app_context():
    auth.create_terminal_token(user.id)  # clears away the unrun one
    assert db().execute("SELECT count(*) FROM terminal_tokens").fetchone()[0] == 2


# ---- The installer and the hooks, against a real server. ----
class Quiet(WSGIRequestHandler):
    def log(self, *args):
        pass


server = make_server("127.0.0.1", 0, app, threaded=True, request_handler=Quiet)
threading.Thread(target=server.serve_forever, daemon=True).start()
site = f"http://127.0.0.1:{server.server_port}"

home = Path(tempfile.mkdtemp())
env = {"HOME": str(home), "PATH": os.environ["PATH"], "SHELL": "/bin/zsh", "TERM": "dumb"}
theirs = {"model": "opus", "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "say done"}]}],
                                     "PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "check"}]}]}}
(home / ".claude").mkdir()
settings = home / ".claude" / "settings.json"
settings.write_text(json.dumps(theirs))
startup = {".zshrc": "export A=1\n", ".bashrc": "export B=2\n", ".bash_profile": "PROMPT_COMMAND='true;'\n"}
for name, text in startup.items():
    (home / name).write_text(text)
project = home / "work" / "my proj"
project.mkdir(parents=True)
run = lambda *args, **kw: subprocess.run(args, env=env, cwd=home, capture_output=True, text=True, timeout=60, **kw)
assert run("git", "init", "-q", str(project)).returncode == 0
assert run("git", "-C", str(project), "remote", "add", "origin", "git@github.com:me/proj.git").returncode == 0

install = lambda key: run("sh", "-c", f"curl -fsSL {site}/install.sh | sh -s -- {key}")
refused = install("wrong-token")
assert refused.returncode != 0 and not (home / ".goalshepherd").exists() and (home / ".zshrc").read_text() == startup[".zshrc"]
done = install(token)
assert done.returncode == 0, done.stderr
# Running it again changes no file, and leaves alone what is waiting to be sent and a Claude reply under way.
(home / ".goalshepherd" / "queue").write_text("1 2 https://github.com/me/waiting\n")
(home / ".goalshepherd" / "claude" / "under-way").write_text("1\n/somewhere\n")
snapshot = lambda: {str(p.relative_to(home)): (p.read_bytes(), p.stat().st_mode) for p in home.rglob("*") if p.is_file() and ".git" not in p.parts}
first = snapshot()
for _ in range(3):
    again = install(token)
    assert again.returncode == 0, again.stderr
    assert snapshot() == first, {k for k in set(first) | set(snapshot()) if first.get(k) != snapshot().get(k)}
assert json.loads((home / ".claude" / "settings.json.before-goalshepherd").read_text()) == theirs
# With a new token, the computer's old connection is replaced, not added to.
with app.app_context():
    newer = auth.create_terminal_token(user.id)
    before = len(terminal.connected(user.id))
assert install(newer).returncode == 0
assert send("").status_code == 401 and send("", headers={"Authorization": f"Bearer {newer}"}).status_code == 200
with app.app_context():
    assert len(terminal.connected(user.id)) == before
token, bearer = newer, {"Authorization": f"Bearer {newer}"}
(home / ".goalshepherd" / "queue").unlink()
for name in startup:
    assert (home / name).read_text().count("# goalshepherd") == 1, name
hooks = json.loads(settings.read_text())["hooks"]
assert [h["command"] for g in hooks["Stop"] for h in g["hooks"]] == ["say done", 'sh "$HOME/.goalshepherd/claude.sh" stop']
assert hooks["PreToolUse"] == theirs["hooks"]["PreToolUse"] and json.loads(settings.read_text())["model"] == "opus"
assert len(hooks["UserPromptSubmit"]) == 1
assert (home / ".goalshepherd" / "header").stat().st_mode & 0o077 == 0

# Each shell, typed into: a command run in the project is recorded.
shells = [["/bin/zsh", "-i"], ["/bin/bash", "-i"], ["/bin/bash", "-il"]]
if shutil.which("bash") != "/bin/bash":
    shells.append([shutil.which("bash"), "-i"])
for shell in shells:
    clear()
    typed = run(*shell, input=f'cd "{project}"\nsleep 2\nfalse\necho status=$?\n\nexit\n')
    assert "status=1" in typed.stdout, (shell, typed.stdout, typed.stderr)  # the hook leaves $? alone
    until(lambda: stored() and stored()[0][2] - stored()[0][1] >= 2)
    assert [row[0] for row in stored()] == [url], (shell, stored())
    time.sleep(1)  # for the sends still under way

# Without a remote, only the folder's name is sent: a repository's top folder, else the folder. Never home.
record = home / ".goalshepherd" / "record.sh"
clear()
run("/bin/zsh", "-i", input=f'cd "{home}"\nsleep 1\nexit\n')
time.sleep(2)
assert stored() == []
plain, bare = home / "work" / "My notes #1 @50%?", home / "work" / "draft"
plain.mkdir()
(bare / "deep" / "er").mkdir(parents=True)
assert run("git", "init", "-q", str(bare)).returncode == 0
for folder, name in ((plain, "My%20notes%20%231%20%4050%25%3F"), (bare / "deep" / "er", "draft")):
    clear()
    run("sh", str(record), str(now - 5), str(now), str(folder))
    assert [row[0] for row in stored()] == [f"https://folder.invalid/{name}"], stored()

# Passwords in a remote's address stay on the computer.
for remote, address in (("https://me:pass@gitlab.com/a/b.git", "https://gitlab.com/a/b"), ("ssh://git@example.org:22/a/b.git/", "https://example.org/a/b")):
    clear()
    run("git", "-C", str(project), "remote", "set-url", "origin", remote)
    run("sh", str(record), str(now - 5), str(now), str(project))
    assert [row[0] for row in stored()] == [address], stored()
run("git", "-C", str(project), "remote", "set-url", "origin", "git@github.com:me/proj.git")

# At most one send an hour: what comes sooner waits, and goes together.
clear()
run("sh", str(record), str(now - 9000), str(now - 8990), str(project))
run("sh", str(record), str(now - 5000), str(now - 4990), str(project))
queue, sent = home / ".goalshepherd" / "queue", home / ".goalshepherd" / "sent"
assert len(stored()) == 1 and len(queue.read_text().splitlines()) == 1
sent.write_text(f"{now - 3500}\n")
run("sh", str(record), str(now - 3000), str(now - 2990), str(project))
assert len(stored()) == 1 and len(queue.read_text().splitlines()) == 2
sent.write_text(f"{now - 3700}\n")
run("sh", str(record), str(now - 5), str(now), str(project))
assert len(stored()) == 4 and not queue.exists() and not (home / ".goalshepherd" / "lock").exists()

# Claude Code's hooks, given what Claude Code gives them.
clear()
message = json.dumps({"session_id": "abc-123", "cwd": str(project), "prompt": 'say "cwd": "/tmp"'}, separators=(",", ":"))
claude = lambda action: run("sh", "-c", f'sh "$HOME/.goalshepherd/claude.sh" {action}', input=message)
assert claude("start").stdout == ""
time.sleep(1)
assert claude("stop").returncode == 0
until(lambda: stored())
assert stored()[0][0] == url and stored()[0][2] > stored()[0][1]

# While the site can't be reached, records wait.
clear()
(home / ".goalshepherd" / "site").write_text("http://127.0.0.1:9\n")
run("sh", str(record), str(now - 9000), str(now - 8990), str(project))
assert stored() == [] and len((home / ".goalshepherd" / "queue").read_text().splitlines()) == 1
(home / ".goalshepherd" / "site").write_text(site + "\n")
(home / ".goalshepherd" / "sent").unlink()  # an hour later
run("sh", str(record), str(now - 5), str(now), str(project))
assert len(stored()) == 2 and not (home / ".goalshepherd" / "queue").exists()

# Removing it leaves the files as they were, but for a blank line.
assert run("sh", str(home / ".goalshepherd" / "uninstall.sh")).returncode == 0
assert not (home / ".goalshepherd").exists()
for name, text in startup.items():
    assert (home / name).read_text() == text, name
assert json.loads(settings.read_text()) == theirs
# Installing and removing again and again adds up to nothing.
for _ in range(2):
    assert install(token).returncode == 0
    assert run("sh", str(home / ".goalshepherd" / "uninstall.sh")).returncode == 0
for name, text in startup.items():
    assert (home / name).read_text() == text, name
assert json.loads(settings.read_text()) == theirs
assert json.loads((home / ".claude" / "settings.json.before-goalshepherd").read_text()) == theirs

# A settings file that can't be read is left as it is.
settings.write_text("{ // not JSON\n")
assert "not added" in install(token).stdout and settings.read_text() == "{ // not JSON\n"

# A new password disconnects the terminals.
with app.app_context():
    auth.set_password(user.id, "another long one")
assert send("").status_code == 401
server.shutdown()
shutil.rmtree(home)
print("ok")
