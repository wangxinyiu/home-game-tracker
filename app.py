from flask import Flask, request, jsonify, send_from_directory
import sqlite3
from datetime import datetime
import os

app = Flask(__name__)
DB_PATH = "poker.db"


def init_db():
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute(
        """CREATE TABLE IF NOT EXISTS sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT, player TEXT, location TEXT, game_type TEXT,
            buy_in REAL, cash_out REAL, hours REAL, notes TEXT
        )"""
    )
    c.execute(
        """CREATE TABLE IF NOT EXISTS games (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT, location TEXT, game_type TEXT, status TEXT DEFAULT 'active',
            started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            settled_at TIMESTAMP,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )"""
    )
    c.execute(
        """CREATE TABLE IF NOT EXISTS game_players (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            game_id INTEGER, player_name TEXT, cash_out REAL DEFAULT NULL,
            FOREIGN KEY (game_id) REFERENCES games(id)
        )"""
    )
    c.execute(
        """CREATE TABLE IF NOT EXISTS game_buyins (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            game_player_id INTEGER, amount REAL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (game_player_id) REFERENCES game_players(id)
        )"""
    )
    c.execute(
        """CREATE TABLE IF NOT EXISTS notes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            content TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )"""
    )
    conn.commit()
    # migrate: add columns if missing
    for col, default in [("started_at", "NULL"), ("settled_at", "NULL")]:
        try:
            conn.execute("ALTER TABLE games ADD COLUMN {} TIMESTAMP DEFAULT {}".format(col, default))
            conn.commit()
        except:
            pass
    # migrate: set cash_out=NULL for unsettled players that have 0
    try:
        conn.execute("UPDATE game_players SET cash_out=NULL WHERE cash_out=0 AND game_id IN (SELECT id FROM games WHERE status='active')")
        conn.commit()
    except:
        pass
    conn.close()


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


@app.route("/")
def index():
    return send_from_directory("templates", "index.html")


@app.route("/admin")
def admin():
    return send_from_directory("templates", "admin.html")


# ---- Sessions API ----

@app.route("/api/sessions", methods=["GET"])
def api_get_sessions():
    conn = get_db()
    rows = conn.execute("SELECT * FROM sessions ORDER BY date, id").fetchall()
    conn.close()
    return jsonify([dict(r) for r in rows])


@app.route("/api/sessions", methods=["POST"])
def api_create_session():
    d = request.json or {}
    conn = get_db()
    cur = conn.execute(
        "INSERT INTO sessions (date,player,location,game_type,buy_in,cash_out,hours,notes) VALUES (?,?,?,?,?,?,?,?)",
        (d.get("date") or datetime.now().strftime("%Y-%m-%d"),
         d.get("player",""), d.get("location",""), d.get("game_type",""),
         float(d.get("buy_in") or 0), float(d.get("cash_out") or 0),
         float(d.get("hours") or 0), d.get("notes","")),
    )
    conn.commit()
    conn.close()
    return jsonify({"id": cur.lastrowid}), 201


@app.route("/api/sessions/<int:sid>", methods=["DELETE"])
def api_delete_session(sid):
    conn = get_db()
    conn.execute("DELETE FROM sessions WHERE id=?", (sid,))
    conn.commit()
    conn.close()
    return jsonify({"ok": True})


# ---- Games (牌局) API ----

@app.route("/api/games", methods=["GET"])
def get_games():
    conn = get_db()
    games = conn.execute("SELECT * FROM games ORDER BY created_at DESC").fetchall()
    result = []
    for g in games:
        gd = dict(g)
        players = conn.execute(
            """SELECT gp.id, gp.player_name, gp.cash_out,
                      COALESCE(SUM(gb.amount),0) as buy_in
               FROM game_players gp
               LEFT JOIN game_buyins gb ON gb.game_player_id = gp.id
               WHERE gp.game_id = ?
               GROUP BY gp.id""",
            (g["id"],),
        ).fetchall()
        plist = []
        for p in players:
            pd = dict(p)
            buyins = conn.execute(
                "SELECT id, amount, created_at FROM game_buyins WHERE game_player_id=? ORDER BY created_at",
                (p["id"],),
            ).fetchall()
            pd["buyins"] = [dict(b) for b in buyins]
            plist.append(pd)
        gd["players"] = plist
        result.append(gd)
    conn.close()
    return jsonify(result)


@app.route("/api/games", methods=["POST"])
def create_game():
    d = request.json or {}
    conn = get_db()
    cur = conn.execute(
        "INSERT INTO games (date,location,game_type,started_at) VALUES (?,?,?,CURRENT_TIMESTAMP)",
        (d.get("date",""), d.get("location",""), d.get("game_type","")),
    )
    conn.commit()
    gid = cur.lastrowid
    conn.close()
    return jsonify({"id": gid}), 201


@app.route("/api/games/<int:gid>", methods=["DELETE"])
def delete_game(gid):
    conn = get_db()
    conn.execute("DELETE FROM game_buyins WHERE game_player_id IN (SELECT id FROM game_players WHERE game_id=?)", (gid,))
    conn.execute("DELETE FROM game_players WHERE game_id=?", (gid,))
    conn.execute("DELETE FROM games WHERE id=?", (gid,))
    conn.commit()
    conn.close()
    return jsonify({"ok": True})


@app.route("/api/games/<int:gid>/players", methods=["POST"])
def add_game_player(gid):
    d = request.json or {}
    conn = get_db()
    cur = conn.execute("INSERT INTO game_players (game_id, player_name) VALUES (?,?)",
                        (gid, d.get("player_name","")))
    pid = cur.lastrowid
    if float(d.get("buy_in") or 0) > 0:
        conn.execute("INSERT INTO game_buyins (game_player_id, amount) VALUES (?,?)",
                      (pid, float(d["buy_in"])))
    conn.commit()
    conn.close()
    return jsonify({"id": pid}), 201


@app.route("/api/games/players/<int:pid>", methods=["DELETE"])
def delete_game_player(pid):
    conn = get_db()
    conn.execute("DELETE FROM game_buyins WHERE game_player_id=?", (pid,))
    conn.execute("DELETE FROM game_players WHERE id=?", (pid,))
    conn.commit()
    conn.close()
    return jsonify({"ok": True})


@app.route("/api/games/players/<int:pid>/buyin", methods=["POST"])
def add_buyin(pid):
    d = request.json or {}
    amt = float(d.get("amount") or 0)
    if amt <= 0:
        return jsonify({"error": "amount must be positive"}), 400
    conn = get_db()
    conn.execute("INSERT INTO game_buyins (game_player_id, amount) VALUES (?,?)",
                  (pid, amt))
    conn.commit()
    conn.close()
    return jsonify({"ok": True})


@app.route("/api/games/buyins/<int:bid>", methods=["DELETE"])
def delete_buyin(bid):
    conn = get_db()
    conn.execute("DELETE FROM game_buyins WHERE id=?", (bid,))
    conn.commit()
    conn.close()
    return jsonify({"ok": True})


@app.route("/api/games/players/<int:pid>/cashout", methods=["POST"])
def set_cashout(pid):
    d = request.json or {}
    conn = get_db()
    amount = d.get("amount")
    if amount is None:
        conn.execute("UPDATE game_players SET cash_out=NULL WHERE id=?", (pid,))
    else:
        conn.execute("UPDATE game_players SET cash_out=? WHERE id=?", (float(amount), pid))
    conn.commit()
    conn.close()
    return jsonify({"ok": True})


@app.route("/api/games/<int:gid>/settle", methods=["POST"])
def settle_game(gid):
    conn = get_db()
    conn.execute('UPDATE games SET status="settled", settled_at=CURRENT_TIMESTAMP WHERE id=?', (gid,))
    conn.commit()
    conn.close()
    return jsonify({"ok": True})


# ---- Notes API ----

@app.route("/api/notes", methods=["GET"])
def get_notes():
    conn = get_db()
    rows = conn.execute("SELECT * FROM notes ORDER BY created_at DESC").fetchall()
    conn.close()
    return jsonify([dict(r) for r in rows])


@app.route("/api/notes", methods=["POST"])
def add_note():
    d = request.json or {}
    conn = get_db()
    cur = conn.execute("INSERT INTO notes (content) VALUES (?)", (d.get("content",""),))
    conn.commit()
    conn.close()
    return jsonify({"id": cur.lastrowid}), 201


@app.route("/api/notes/<int:nid>", methods=["DELETE"])
def delete_note(nid):
    conn = get_db()
    conn.execute("DELETE FROM notes WHERE id=?", (nid,))
    conn.commit()
    conn.close()
    return jsonify({"ok": True})


if __name__ == "__main__":
    init_db()
    app.run(host="0.0.0.0", port=5000)
