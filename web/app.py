"""MinClutter settings site. Settings live in the browser extension, so the
server only serves pages and stores nothing."""

from flask import Flask, render_template

app = Flask(__name__)


@app.route("/")
def index():
    return render_template("index.html")


if __name__ == "__main__":
    # Port 8000 because macOS uses 5000 for AirPlay.
    app.run(port=8000)
