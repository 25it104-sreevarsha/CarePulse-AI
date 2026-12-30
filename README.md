# CarePulse AI — Healthcare Chatbot System

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Render-0f766e?style=for-the-badge)](https://carepulse-ai-healthcare-chatbot.onrender.com)
[![Python](https://img.shields.io/badge/Python-3.12+-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![Flask](https://img.shields.io/badge/Flask-3.x-000000?style=for-the-badge&logo=flask&logoColor=white)](https://flask.palletsprojects.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-0284c7?style=for-the-badge)](LICENSE)

An intelligent, secure, full-stack **AI Healthcare Chatbot System** built with **Python (Flask)** and a pure-Python NLP triage engine — offering 24×7 symptom guidance, emergency red-flag detection, specialist discovery, appointment booking, analytics, and a searchable health FAQ.

## Live Demo

**[https://carepulse-ai-healthcare-chatbot.onrender.com](https://carepulse-ai-healthcare-chatbot.onrender.com)**

| Page | Link |
| --- | --- |
| Home | https://carepulse-ai-healthcare-chatbot.onrender.com/ |
| AI Chatbot | https://carepulse-ai-healthcare-chatbot.onrender.com/chat |
| Doctors & Booking | https://carepulse-ai-healthcare-chatbot.onrender.com/appointments |
| Analytics Dashboard | https://carepulse-ai-healthcare-chatbot.onrender.com/dashboard |
| Health FAQ | https://carepulse-ai-healthcare-chatbot.onrender.com/faq |
| Health Check API | https://carepulse-ai-healthcare-chatbot.onrender.com/api/health |

> **Demo Account:** `demo@carepulse.health` / `CarePulse@123`
>
> **Note:** On Render's free tier, the app may take ~30 seconds to wake up after inactivity, and SQLite data resets on container restarts/redeploys (demo data auto-reseeds automatically).

> **Medical Disclaimer:** CarePulse AI provides general health information only and is **not** a substitute for professional medical advice, diagnosis, or treatment. Always consult a qualified physician or call emergency services (**108 / 112 / 911**) for urgent symptoms.

---

## Features

- **Pure-Python NLP Healthcare Engine (`healthcare_engine.py`)**
  - Weighted TF-IDF scoring, synonym expansion, stemming, bigram matching, and fuzzy typo tolerance.
  - Symptom extraction across **18 common conditions**, **26 healthcare intents**, and **10 specialist profiles** defined in [`intent.json`](intent.json).
- **Emergency Red-Flag Triage**
  - High-priority safety banners and crisis helpline numbers (`108 / 112 / 911`, `14416`, `988`) triggered immediately for cardiac, stroke, respiratory, severe bleeding, or self-harm keywords.
- **Modern Responsive UI**
  - Light / **Dark mode** toggle persisted in `localStorage`.
  - Typing indicator, follow-up prompt chips, optional Web Speech **voice input**, live **character counter (`0/1000`)**, per-message **Copy** button, scroll-to-bottom button, live triage sidebar, and chat transcript export.
- **Specialists & Appointment Scheduling**
  - Search and filter 10 doctors by specialty, view consultation fees and availability, book slots via modal, and cancel appointments.
- **Real-Time Analytics Dashboard**
  - Tracks total chat sessions, messages processed, active appointments, emergency alerts, average NLP confidence, intent categories, triage severity breakdown, and top detected symptoms.
- **Searchable Health FAQ**
  - Dynamically generated from `intent.json` with live search, category filters, and one-click "Ask AI Chatbot" links.
- **Security Hardening**
  - Parameterized **SQLite** queries (zero SQL injection), salted password hashing via `werkzeug.security`, HTTP-only `SameSite=Lax` session cookies, security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`), XSS-safe DOM rendering, and environment-based `CAREPULSE_SECRET_KEY`.

---

## Project Structure

```text
CarePulse-AI/
├── app.py                  # Flask server & REST API routes
├── healthcare_engine.py    # Pure-Python NLP intent & triage engine
├── database.py             # SQLite schema, auth hashing & analytics
├── intent.json             # Healthcare intents, synonyms, symptoms & doctors
├── templates/              # Jinja2 HTML templates (base, home, chat, appointments, dashboard, faq, auth)
├── static/
│   ├── css/app.css         # Responsive light/dark clinical theme
│   └── js/app.js           # XSS-safe frontend controller & voice input
├── preview_server.js       # Optional zero-dependency Node.js preview server
├── requirements.txt        # Python dependencies (Flask, Werkzeug, Gunicorn)
├── Procfile                # WSGI start command
├── render.yaml             # Render free-tier Blueprint config
├── runtime.txt             # Python runtime pin
├── LICENSE                 # MIT License
└── README.md
```

---

## API Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Service health check & loaded intent count |
| `POST` | `/api/chat` | Send a message and receive NLP reply, triage level, symptoms & follow-ups |
| `GET` / `DELETE` | `/api/history` | Fetch or clear the current session chat history |
| `GET` | `/api/doctors` | List/filter doctors (`?specialty=` & `?q=`) |
| `GET` / `POST` | `/api/appointments` | List or book clinic appointments |
| `POST` | `/api/appointments/<id>/cancel` | Cancel a confirmed appointment |
| `GET` | `/api/stats` | Analytics KPIs, category distribution & recent triage events |
| `GET` | `/api/faq` | Searchable healthcare FAQ (`?category=` & `?q=`) |
| `POST` | `/api/register`, `/api/login`, `/api/logout` | Session-based user authentication |
| `GET` | `/api/me` | Current authenticated user |

---

## Run Locally

### Option 1: Python (Flask)
```bash
git clone https://github.com/25it104-sreevarsha/CarePulse-AI.git
cd CarePulse-AI
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python app.py
```
Open `http://127.0.0.1:3100`.

### Option 2: Zero-Dependency Node.js Preview
```bash
node preview_server.js
```
Open `http://127.0.0.1:3100`.

---

## Deployment (Render)

This repo includes [`render.yaml`](render.yaml) (`plan: free`), [`Procfile`](Procfile), and [`runtime.txt`](runtime.txt).

Environment variables used in production:
- `CAREPULSE_SECRET_KEY` — random secret for Flask sessions (auto-generated in `render.yaml`).
- `DATABASE_PATH` *(optional)* — path to persist SQLite DB when attaching a persistent disk (e.g., `/data/carepulse.db`).
- `PORT` — automatically injected by Render/Railway.

---

## License

Released under the [MIT License](LICENSE).
