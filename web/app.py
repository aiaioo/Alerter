"""MinClutter site. Limits and the queue live in the browser extension, and the
plan and goals in the page's local storage, so the server only serves pages and stores
nothing."""

from flask import Flask, redirect, render_template, url_for

app = Flask(__name__)


# Opening the app goes to the Plan page; Home has its own address.
@app.route("/")
def start():
    return redirect(url_for("plan"))


@app.route("/home/")
def index():
    return render_template("index.html")


@app.route("/todos/")
def todos():
    return render_template("todos.html")


@app.route("/goals/")
def goals():
    return render_template("goals.html")


@app.route("/limits/")
def limits():
    return render_template("limits.html")


@app.route("/queue/")
def queue():
    return render_template("queue.html")


@app.route("/plan/")
def plan():
    return render_template("plan.html")


if __name__ == "__main__":
    # Port 8000 because macOS uses 5000 for AirPlay.
    app.run(port=8000)
