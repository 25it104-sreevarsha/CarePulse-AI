"""CarePulse AI Healthcare Chatbot — Flask Web Application.

Replaces the legacy crop-prediction / banking / inventory mashup with a clean,
secure, SQLite-backed healthcare assistant featuring:
- Zero hardcoded database credentials or SQL injection vulnerabilities
- Salted password hashing (Werkzeug) and HTTP-only session cookies
- Pure-Python NLP healthcare intent & emergency red-flag triage engine
- Specialist directory, appointment booking & cancellation
- Real-time analytics dashboard and searchable health FAQ
"""

from __future__ import annotations

import os
import re
import secrets
import sqlite3
import uuid
from pathlib import Path

from flask import Flask, jsonify, render_template, request, session

from database import Database
from healthcare_engine import HealthcareChatbotEngine

BASE_DIR = Path(__file__).resolve().parent
INTENT_PATH = BASE_DIR / "intent.json"
DB_PATH = Path(os.environ.get("DATABASE_PATH", str(BASE_DIR / "carepulse.db")))

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def create_app() -> Flask:
    app = Flask(
        __name__,
        template_folder=str(BASE_DIR / "templates"),
        static_folder=str(BASE_DIR / "static"),
    )
    app.secret_key = os.environ.get("CAREPULSE_SECRET_KEY") or secrets.token_hex(32)
    app.config.update(
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        MAX_CONTENT_LENGTH=2 * 1024 * 1024,
        TEMPLATES_AUTO_RELOAD=True,
    )

    engine = HealthcareChatbotEngine(INTENT_PATH)
    db = Database(DB_PATH)

    def get_chat_session_id() -> str:
        if "chat_sid" not in session:
            session["chat_sid"] = f"sess-{uuid.uuid4().hex[:12]}"
        return session["chat_sid"]

    def current_user() -> dict | None:
        return session.get("user")

    @app.after_request
    def security_headers(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "SAMEORIGIN"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        return response

    # ── Page Routes ──────────────────────────────────────────────────────────
    @app.route("/")
    def home():
        return render_template("index.html", page="home")

    @app.route("/chat")
    @app.route("/dataloader")
    def chat_page():
        return render_template("chat.html", page="chat")

    @app.route("/appointments")
    def appointments_page():
        return render_template("appointments.html", page="appointments")

    @app.route("/dashboard")
    def dashboard_page():
        return render_template("dashboard.html", page="dashboard")

    @app.route("/faq")
    def faq_page():
        return render_template("faq.html", page="faq")

    @app.route("/login")
    def login_page():
        return render_template("login.html", page="login")

    @app.route("/register")
    def register_page():
        return render_template("register.html", page="register")

    # ── Auth API ─────────────────────────────────────────────────────────────
    @app.route("/api/me", methods=["GET"])
    def api_me():
        return jsonify({"user": current_user()})

    @app.route("/api/register", methods=["POST"])
    def api_register():
        data = request.get_json(silent=True) or {}
        full_name = str(data.get("full_name", "")).strip()
        email = str(data.get("email", "")).strip().lower()
        password = str(data.get("password", ""))
        phone = str(data.get("phone", "")).strip()

        if len(full_name) < 2:
            return jsonify({"error": "Please enter your full name (at least 2 characters)."}), 400
        if not EMAIL_RE.match(email):
            return jsonify({"error": "Please enter a valid email address."}), 400
        if len(password) < 8:
            return jsonify({"error": "Password must be at least 8 characters long."}), 400

        try:
            user = db.create_user(full_name, email, password, phone)
        except sqlite3.IntegrityError:
            return jsonify({"error": "An account with this email already exists."}), 409

        session["user"] = user
        return jsonify({"user": user, "message": "Account created successfully."}), 201

    @app.route("/api/login", methods=["POST"])
    def api_login():
        data = request.get_json(silent=True) or {}
        email = str(data.get("email", "")).strip().lower()
        password = str(data.get("password", ""))

        if not EMAIL_RE.match(email) or not password:
            return jsonify({"error": "Please enter both email and password."}), 400

        user = db.authenticate_user(email, password)
        if not user:
            return jsonify({"error": "Invalid email or password."}), 401

        session["user"] = user
        return jsonify({"user": user, "message": "Signed in successfully."})

    @app.route("/api/logout", methods=["POST"])
    def api_logout():
        session.pop("user", None)
        return jsonify({"message": "Signed out."})

    # ── Chat API ─────────────────────────────────────────────────────────────
    @app.route("/api/chat", methods=["POST"])
    def api_chat():
        data = request.get_json(silent=True) or {}
        message = str(data.get("message", "")).strip()
        if not message:
            return jsonify({"error": "Message cannot be empty."}), 400
        if len(message) > 1000:
            return jsonify({"error": "Message is too long (max 1000 characters)."}), 400

        sid = get_chat_session_id()
        user = current_user()
        uid = user["id"] if user else None

        db.save_message(sid, uid, "user", message)
        result = engine.respond(message)
        db.save_message(
            sid,
            uid,
            "bot",
            result["reply"],
            intent=result["intent"],
            category=result["category"],
            triage=result["triage"],
            confidence=result["confidence"],
            symptoms=result["symptoms"],
            specialty=result["recommended_specialty"],
        )
        return jsonify(result)

    @app.route("/api/history", methods=["GET"])
    def api_history():
        sid = get_chat_session_id()
        return jsonify({"session_id": sid, "messages": db.get_history(sid)})

    @app.route("/api/history", methods=["DELETE"])
    def api_clear_history():
        sid = get_chat_session_id()
        db.clear_history(sid)
        return jsonify({"message": "Chat history cleared."})

    # ── Doctors & Appointments API ───────────────────────────────────────────
    @app.route("/api/doctors", methods=["GET"])
    def api_doctors():
        specialty = request.args.get("specialty", "")
        query = request.args.get("q", "")
        doctors = engine.get_doctors(specialty=specialty, query=query)
        specialties = sorted({d["specialty"] for d in engine.doctors})
        return jsonify({"doctors": doctors, "specialties": specialties})

    @app.route("/api/appointments", methods=["GET"])
    def api_list_appointments():
        user = current_user()
        uid = user["id"] if user else None
        return jsonify({"appointments": db.list_appointments(uid)})

    @app.route("/api/appointments", methods=["POST"])
    def api_create_appointment():
        data = request.get_json(silent=True) or {}
        patient_name = str(data.get("patient_name", "")).strip()
        patient_email = str(data.get("patient_email", "")).strip().lower()
        patient_phone = str(data.get("patient_phone", "")).strip()
        doctor_id = str(data.get("doctor_id", "")).strip()
        appt_date = str(data.get("appt_date", "")).strip()
        appt_time = str(data.get("appt_time", "")).strip()
        reason = str(data.get("reason", "")).strip()

        if len(patient_name) < 2:
            return jsonify({"error": "Patient name is required."}), 400
        if not EMAIL_RE.match(patient_email):
            return jsonify({"error": "A valid email address is required."}), 400
        if not appt_date or not appt_time:
            return jsonify({"error": "Please select both date and time slot."}), 400

        doctor = next((d for d in engine.doctors if d["id"] == doctor_id), None)
        if not doctor:
            return jsonify({"error": "Selected doctor was not found."}), 404

        user = current_user()
        uid = user["id"] if user else None
        appt = db.create_appointment(
            {
                "patient_name": patient_name,
                "patient_email": patient_email,
                "patient_phone": patient_phone,
                "doctor_id": doctor["id"],
                "doctor_name": doctor["name"],
                "specialty": doctor["specialty"],
                "appt_date": appt_date,
                "appt_time": appt_time,
                "reason": reason[:400],
            },
            uid,
        )
        return jsonify({"appointment": appt, "message": "Appointment confirmed."}), 201

    @app.route("/api/appointments/<appt_id>/cancel", methods=["POST"])
    def api_cancel_appointment(appt_id: str):
        if not db.cancel_appointment(appt_id):
            return jsonify({"error": "Appointment not found or already cancelled."}), 404
        return jsonify({"message": "Appointment cancelled."})

    # ── Analytics & FAQ API ──────────────────────────────────────────────────
    @app.route("/api/stats", methods=["GET"])
    def api_stats():
        stats = db.get_analytics()
        stats["total_intents"] = len(engine.intents)
        stats["total_doctors"] = len(engine.doctors)
        return jsonify(stats)

    @app.route("/api/faq", methods=["GET"])
    def api_faq():
        query = request.args.get("q", "").strip().lower()
        category = request.args.get("category", "").strip().lower()
        items = engine.get_faq_items()
        categories = sorted({item["category"] for item in items})
        if category and category != "all":
            items = [i for i in items if i["category"].lower() == category]
        if query:
            items = [
                i for i in items
                if query in i["question"].lower()
                or query in i["answer"].lower()
                or query in i["specialty"].lower()
                or any(query in kw.lower() for kw in i["keywords"])
            ]
        return jsonify({"items": items, "categories": categories})

    @app.route("/api/health", methods=["GET"])
    def api_health():
        return jsonify({"status": "ok", "service": "CarePulse AI Healthcare Chatbot", "intents": len(engine.intents)})

    return app


app = create_app()

if __name__ == "__main__":
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "3100"))
    debug = os.environ.get("FLASK_DEBUG", "0") == "1"
    app.run(host=host, port=port, debug=debug)
