# CarePulse AI — Artificial Intelligence Healthcare Chatbot System

A modern, secure, full-stack **AI Healthcare Chatbot System** featuring 24×7 symptom triage, emergency red-flag detection, specialist discovery, appointment booking, analytics, and a searchable health FAQ.

> **Medical Disclaimer:** CarePulse AI provides general health information only and is not a substitute for professional medical advice, diagnosis, or treatment. Always call local emergency services (**108 / 112 / 911**) for urgent symptoms.

## Key Features
- **Pure-Python NLP Healthcare Engine (`healthcare_engine.py`)**: Weighted TF-IDF scoring, synonym expansion, stemming, bigram bonus, fuzzy typo matching, and symptom extraction backed by a clean, valid `intent.json` (26 healthcare intents, 18 symptom rules, 10 specialist profiles).
- **Emergency Red-Flag Triage**: Instant high-priority alert banners and crisis helpline info for cardiac, stroke, respiratory, severe bleeding, and mental-health crisis triggers.
- **Secure Backend (`app.py` + `database.py`)**:
  - Replaced legacy hardcoded MySQL credentials with parameterized **SQLite** storage (`carepulse.db`).
  - Salted password hashing (`werkzeug.security`), HTTP-only `SameSite=Lax` sessions, security headers, and strict server-side input validation.
  - Zero SQL injection, zero plaintext password logging, zero XSS (`escapeHtml` + safe DOM rendering).
- **Modern Responsive UI (`templates/` + `static/`)**:
  - **Home (`/`)**: Hero overview with live quick-try prompt box.
  - **AI Chatbot (`/chat`)**: Typing indicator, follow-up chips, optional Web Speech voice input, live triage sidebar, transcript export, and clear history.
  - **Doctors & Booking (`/appointments`)**: Filterable specialist directory, modal booking form, live appointment management & cancellation.
  - **Analytics (`/dashboard`)**: Live KPIs, intent category chart, triage severity breakdown, top symptoms, and recent triage log.
  - **Health FAQ (`/faq`)**: Searchable & filterable accordion generated dynamically from `intent.json`.

## Running with Python (Flask)
```bash
pip install -r requirements.txt
python app.py
```
Open `http://127.0.0.1:3100`.

### Demo Login
- **Email:** `demo@carepulse.health`
- **Password:** `CarePulse@123`

## Running the Zero-Dependency Live Preview (Node.js)
If Python is not yet installed on your machine, you can preview the exact same templates, styles, client scripts, and `intent.json` NLP logic using Node.js:
```bash
node preview_server.js
```
Open `http://127.0.0.1:3100`.

## Security & Architecture Improvements Over Original Repo
1. Replaced unrelated legacy code (crop prediction, bank chatbot, inventory ABC/XYZ, malformed college-admission `intent.json`) with a real healthcare chatbot system.
2. Eliminated hardcoded remote MySQL credentials (`182.50.133.84` / `ascroot`) and all SQL string concatenation.
3. Removed plaintext password GET query parameters, stdout password logging, XSS-prone `innerHTML` usage, duplicate Flask routes, undefined functions, and ASP.NET leftovers.
4. Added `requirements.txt`, `.gitignore`, and a clean `chatbot/app.py` compatibility wrapper.
