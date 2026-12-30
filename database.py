"""SQLite persistence layer with parameterized queries and secure password hashing."""

from __future__ import annotations

import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from werkzeug.security import check_password_hash, generate_password_hash


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Database:
    """Thread-safe lightweight SQLite store replacing hardcoded MySQL credentials."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.init_schema()
        self.seed_demo_data()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init_schema(self) -> None:
        with self.connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    full_name TEXT NOT NULL,
                    email TEXT UNIQUE NOT NULL,
                    password_hash TEXT NOT NULL,
                    phone TEXT DEFAULT '',
                    role TEXT DEFAULT 'patient',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS chat_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NOT NULL,
                    user_id TEXT,
                    sender TEXT NOT NULL CHECK (sender IN ('user', 'bot')),
                    message TEXT NOT NULL,
                    intent TEXT DEFAULT '',
                    category TEXT DEFAULT '',
                    triage TEXT DEFAULT 'info',
                    confidence REAL DEFAULT 0.0,
                    symptoms_json TEXT DEFAULT '[]',
                    specialty TEXT DEFAULT '',
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
                );

                CREATE TABLE IF NOT EXISTS appointments (
                    id TEXT PRIMARY KEY,
                    user_id TEXT,
                    patient_name TEXT NOT NULL,
                    patient_email TEXT NOT NULL,
                    patient_phone TEXT DEFAULT '',
                    doctor_id TEXT NOT NULL,
                    doctor_name TEXT NOT NULL,
                    specialty TEXT NOT NULL,
                    appt_date TEXT NOT NULL,
                    appt_time TEXT NOT NULL,
                    reason TEXT DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'Confirmed',
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
                );
                """
            )

    def seed_demo_data(self) -> None:
        with self.connect() as conn:
            demo_email = "demo@carepulse.health"
            existing = conn.execute("SELECT id FROM users WHERE email = ?", (demo_email,)).fetchone()
            if not existing:
                conn.execute(
                    """
                    INSERT INTO users (id, full_name, email, password_hash, phone, role, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        "usr-demo",
                        "Alex Rivera",
                        demo_email,
                        generate_password_hash("CarePulse@123"),
                        "9876543210",
                        "patient",
                        _utc_now(),
                    ),
                )

            msg_count = conn.execute("SELECT COUNT(*) FROM chat_messages").fetchone()[0]
            if msg_count == 0:
                samples = [
                    ("seed-1", "user", "I have a fever and headache since yesterday", "", "", "info", 0.0, [], ""),
                    ("seed-1", "bot", "Rest, hydrate, and monitor temperature.", "fever_flu", "Symptoms", "urgent", 0.89, [{"name": "Fever", "specialty": "General Physician", "severity": "moderate"}, {"name": "Headache", "specialty": "Neurologist", "severity": "low"}], "General Physician"),
                    ("seed-2", "user", "Tips for managing diabetes diet", "", "", "info", 0.0, [], ""),
                    ("seed-2", "bot", "Focus on high-fiber low-glycemic foods.", "diabetes_care", "Chronic Care", "routine", 0.91, [{"name": "High Blood Sugar", "specialty": "Endocrinologist", "severity": "moderate"}], "Endocrinologist"),
                    ("seed-3", "user", "First aid for minor burns", "", "", "info", 0.0, [], ""),
                    ("seed-3", "bot", "Cool under running water for 10-20 min.", "first_aid_burns_cuts", "First Aid", "urgent", 0.94, [{"name": "Burn / Cut", "specialty": "General Physician", "severity": "moderate"}], "General Physician"),
                    ("seed-4", "user", "I have a skin rash and itching", "", "", "info", 0.0, [], ""),
                    ("seed-4", "bot", "Wash gently and apply a cool compress.", "skin_allergy", "Symptoms", "routine", 0.88, [{"name": "Skin Rash", "specialty": "Dermatologist", "severity": "low"}], "Dermatologist"),
                ]
                for sid, sender, msg, intent, cat, triage, conf, syms, spec in samples:
                    conn.execute(
                        """
                        INSERT INTO chat_messages
                            (session_id, user_id, sender, message, intent, category, triage, confidence, symptoms_json, specialty, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (sid, "usr-demo", sender, msg, intent, cat, triage, conf, json.dumps(syms), spec, _utc_now()),
                    )

            appt_count = conn.execute("SELECT COUNT(*) FROM appointments").fetchone()[0]
            if appt_count == 0:
                conn.execute(
                    """
                    INSERT INTO appointments
                        (id, user_id, patient_name, patient_email, patient_phone, doctor_id, doctor_name, specialty, appt_date, appt_time, reason, status, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        "APT-1001",
                        "usr-demo",
                        "Alex Rivera",
                        demo_email,
                        "9876543210",
                        "doc-1",
                        "Dr. Ananya Rao",
                        "General Physician",
                        datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                        "04:30 PM",
                        "Follow-up on viral fever and fatigue",
                        "Confirmed",
                        _utc_now(),
                    ),
                )

    def create_user(self, full_name: str, email: str, password: str, phone: str = "") -> dict[str, Any]:
        email_norm = email.strip().lower()
        uid = f"usr-{uuid.uuid4().hex[:8]}"
        pw_hash = generate_password_hash(password)
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO users (id, full_name, email, password_hash, phone, role, created_at)
                VALUES (?, ?, ?, ?, ?, 'patient', ?)
                """,
                (uid, full_name.strip(), email_norm, pw_hash, phone.strip(), _utc_now()),
            )
        return {"id": uid, "full_name": full_name.strip(), "email": email_norm, "phone": phone.strip()}

    def authenticate_user(self, email: str, password: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT id, full_name, email, password_hash, phone, role FROM users WHERE email = ?",
                (email.strip().lower(),),
            ).fetchone()
        if not row or not check_password_hash(row["password_hash"], password):
            return None
        return {
            "id": row["id"],
            "full_name": row["full_name"],
            "email": row["email"],
            "phone": row["phone"],
            "role": row["role"],
        }

    def save_message(
        self,
        session_id: str,
        user_id: str | None,
        sender: str,
        message: str,
        intent: str = "",
        category: str = "",
        triage: str = "info",
        confidence: float = 0.0,
        symptoms: list[dict[str, Any]] | None = None,
        specialty: str = "",
    ) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO chat_messages
                    (session_id, user_id, sender, message, intent, category, triage, confidence, symptoms_json, specialty, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    session_id,
                    user_id,
                    sender,
                    message,
                    intent,
                    category,
                    triage,
                    float(confidence),
                    json.dumps(symptoms or []),
                    specialty,
                    _utc_now(),
                ),
            )

    def get_history(self, session_id: str, limit: int = 100) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT sender, message, intent, category, triage, confidence, symptoms_json, specialty, created_at
                FROM chat_messages
                WHERE session_id = ?
                ORDER BY id ASC
                LIMIT ?
                """,
                (session_id, limit),
            ).fetchall()
        result: list[dict[str, Any]] = []
        for row in rows:
            result.append({
                "sender": row["sender"],
                "message": row["message"],
                "intent": row["intent"],
                "category": row["category"],
                "triage": row["triage"],
                "confidence": row["confidence"],
                "symptoms": json.loads(row["symptoms_json"] or "[]"),
                "specialty": row["specialty"],
                "created_at": row["created_at"],
            })
        return result

    def clear_history(self, session_id: str) -> None:
        with self.connect() as conn:
            conn.execute("DELETE FROM chat_messages WHERE session_id = ?", (session_id,))

    def create_appointment(self, payload: dict[str, Any], user_id: str | None) -> dict[str, Any]:
        appt_id = f"APT-{uuid.uuid4().hex[:6].upper()}"
        now = _utc_now()
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO appointments
                    (id, user_id, patient_name, patient_email, patient_phone, doctor_id, doctor_name, specialty, appt_date, appt_time, reason, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Confirmed', ?)
                """,
                (
                    appt_id,
                    user_id,
                    payload["patient_name"],
                    payload["patient_email"],
                    payload.get("patient_phone", ""),
                    payload["doctor_id"],
                    payload["doctor_name"],
                    payload["specialty"],
                    payload["appt_date"],
                    payload["appt_time"],
                    payload.get("reason", ""),
                    now,
                ),
            )
        return {
            "id": appt_id,
            **payload,
            "status": "Confirmed",
            "created_at": now,
        }

    def list_appointments(self, user_id: str | None = None) -> list[dict[str, Any]]:
        with self.connect() as conn:
            if user_id:
                rows = conn.execute(
                    "SELECT * FROM appointments WHERE user_id = ? OR user_id IS NULL ORDER BY created_at DESC",
                    (user_id,),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM appointments ORDER BY created_at DESC").fetchall()
        return [dict(r) for r in rows]

    def cancel_appointment(self, appt_id: str) -> bool:
        with self.connect() as conn:
            cur = conn.execute(
                "UPDATE appointments SET status = 'Cancelled' WHERE id = ? AND status != 'Cancelled'",
                (appt_id,),
            )
            return cur.rowcount > 0

    def get_analytics(self) -> dict[str, Any]:
        with self.connect() as conn:
            total_users = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
            total_messages = conn.execute("SELECT COUNT(*) FROM chat_messages").fetchone()[0]
            total_sessions = conn.execute("SELECT COUNT(DISTINCT session_id) FROM chat_messages").fetchone()[0]
            total_appointments = conn.execute("SELECT COUNT(*) FROM appointments WHERE status = 'Confirmed'").fetchone()[0]

            bot_rows = conn.execute(
                "SELECT intent, category, triage, confidence, symptoms_json FROM chat_messages WHERE sender = 'bot'"
            ).fetchall()

            recent_rows = conn.execute(
                """
                SELECT session_id, message, intent, category, triage, confidence, created_at
                FROM chat_messages
                WHERE sender = 'bot'
                ORDER BY id DESC
                LIMIT 8
                """
            ).fetchall()

        cat_counts: dict[str, int] = {}
        triage_counts: dict[str, int] = {"emergency": 0, "urgent": 0, "routine": 0, "info": 0}
        symptom_counts: dict[str, int] = {}
        conf_sum = 0.0
        conf_n = 0

        for r in bot_rows:
            cat = r["category"] or "General"
            cat_counts[cat] = cat_counts.get(cat, 0) + 1
            tri = r["triage"] or "info"
            triage_counts[tri] = triage_counts.get(tri, 0) + 1
            if r["confidence"] and r["confidence"] > 0:
                conf_sum += float(r["confidence"])
                conf_n += 1
            for s in json.loads(r["symptoms_json"] or "[]"):
                name = s.get("name", "")
                if name:
                    symptom_counts[name] = symptom_counts.get(name, 0) + 1

        avg_conf = round((conf_sum / conf_n) * 100, 1) if conf_n else 0.0
        top_symptoms = sorted(symptom_counts.items(), key=lambda x: x[1], reverse=True)[:6]
        cat_distribution = sorted(cat_counts.items(), key=lambda x: x[1], reverse=True)

        return {
            "total_users": total_users,
            "total_messages": total_messages,
            "total_sessions": total_sessions,
            "total_appointments": total_appointments,
            "emergency_alerts": triage_counts.get("emergency", 0),
            "avg_confidence": avg_conf,
            "triage_breakdown": triage_counts,
            "category_distribution": [{"label": k, "count": v} for k, v in cat_distribution],
            "top_symptoms": [{"label": k, "count": v} for k, v in top_symptoms],
            "recent_interactions": [dict(r) for r in recent_rows],
        }
