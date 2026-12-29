
import sqlite3
from pathlib import Path

from flask import Blueprint, request, jsonify, session
from werkzeug.security import generate_password_hash, check_password_hash

# Database location
BASE_DIR = Path(__file__).resolve().parent.parent
DB_PATH = BASE_DIR / "smartmove_users.db"

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")


# Create database and users table
def init_auth_db():
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL
            )
        """)


# REGISTER
@auth_bp.route("/register", methods=["POST"])
def register():
    data = request.get_json(silent=True) or {}

    name = str(data.get("name", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    password = data.get("password", "")

    if len(name) < 2:
        return jsonify({"error": "Please enter your full name."}), 400

    if "@" not in email or "." not in email:
        return jsonify({"error": "Please enter a valid email."}), 400

    if not isinstance(password, str) or len(password) < 8:
        return jsonify({
            "error": "Password must contain at least 8 characters."
        }), 400

    password_hash = generate_password_hash(password)

    try:
        with sqlite3.connect(DB_PATH) as conn:
            conn.execute(
                "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)",
                (name, email, password_hash)
            )

        # Registration does not automatically log in the user.
        return jsonify({
            "message": "Account created successfully. Please log in."
        }), 201

    except sqlite3.IntegrityError:
        return jsonify({
            "error": "An account with this email already exists."
        }), 409


# LOGIN
@auth_bp.route("/login", methods=["POST"])
def login():
    data = request.get_json(silent=True) or {}

    email = str(data.get("email", "")).strip().lower()
    password = data.get("password", "")

    if not email or not isinstance(password, str) or not password:
        return jsonify({
            "error": "Email and password are required."
        }), 400

    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        user = conn.execute(
            "SELECT * FROM users WHERE email = ?", (email,)
        ).fetchone()

    if not user:
        return jsonify({
            "error": "Account not found. Please create an account first."
        }), 401

    if not check_password_hash(user["password_hash"], password):
        return jsonify({
            "error": "Incorrect password. Please try again."
        }), 401

    session.clear()
    session["user_id"] = user["id"]
    session["email"] = user["email"]
    session["name"] = user["name"]

    return jsonify({
        "message": "Login successful.",
        "user": {
            "name": user["name"],
            "email": user["email"]
        }
    })


# CHECK CURRENT SESSION
@auth_bp.route("/me", methods=["GET"])
def current_user():
    if "user_id" not in session:
        return jsonify({"error": "Not logged in."}), 401

    return jsonify({
        "user": {
            "name": session.get("name"),
            "email": session.get("email")
        }
    })


# LOGOUT
@auth_bp.route("/logout", methods=["POST"])
def logout():
    session.clear()
    return jsonify({"message": "Logged out successfully."})
