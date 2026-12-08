"""The PostgreSQL connection, one per request."""

import psycopg
from flask import current_app, g


def db():
    if "db" not in g:
        g.db = psycopg.connect(current_app.config["DATABASE_URL"], autocommit=True)
    return g.db


def one(sql, *args):
    return db().execute(sql, args).fetchone()


def close_db(_error=None):
    if "db" in g:
        g.pop("db").close()
