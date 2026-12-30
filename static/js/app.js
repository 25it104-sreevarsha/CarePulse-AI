/* CarePulse AI Healthcare Chatbot — XSS-safe Frontend Controller */
(() => {
  "use strict";

  const state = {
    user: null,
    doctors: [],
    specialties: [],
    detectedSymptoms: new Map(),
    lastTriage: "info",
    lastSpecialty: "General Physician",
    recognition: null,
    listening: false,
  };

  /* ── Safe Utilities ─────────────────────────────────────────────────── */
  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  // Escapes first, then converts limited safe markdown (**bold**, *italic*, newlines)
  function renderSafeRichText(text) {
    let html = escapeHtml(text);
    html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
    html = html.replace(/\n/g, "<br>");
    return html;
  }

  function formatTime(iso) {
    try {
      const d = iso ? new Date(iso) : new Date();
      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    } catch {
      return "";
    }
  }

  function showToast(msg) {
    let wrap = document.querySelector(".toast-container");
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.className = "toast-container";
      document.body.appendChild(wrap);
    }
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  async function apiFetch(url, options = {}) {
    const res = await fetch(url, {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function triageBadgeClass(triage) {
    if (triage === "emergency") return "badge-emergency";
    if (triage === "urgent") return "badge-urgent";
    if (triage === "routine") return "badge-routine";
    return "badge-info";
  }

  /* ── Shared Auth & Navbar ───────────────────────────────────────────── */
  async function loadCurrentUser() {
    try {
      const data = await apiFetch("/api/me");
      state.user = data.user || null;
      renderAuthNav();
    } catch {
      // ignore offline check
    }
  }

  function renderAuthNav() {
    const slot = document.getElementById("navAuthSlot");
    if (!slot) return;
    slot.innerHTML = "";
    if (state.user) {
      const chip = document.createElement("span");
      chip.className = "badge badge-routine";
      chip.textContent = state.user.full_name.split(" ")[0];
      const logoutBtn = document.createElement("button");
      logoutBtn.className = "btn btn-secondary btn-sm";
      logoutBtn.textContent = "Sign Out";
      logoutBtn.addEventListener("click", async () => {
        await apiFetch("/api/logout", { method: "POST" });
        state.user = null;
        renderAuthNav();
        showToast("Signed out successfully.");
      });
      slot.append(chip, logoutBtn);
    } else {
      const loginLink = document.createElement("a");
      loginLink.href = "/login";
      loginLink.className = "btn btn-ghost btn-sm";
      loginLink.textContent = "Sign In";
      const regLink = document.createElement("a");
      regLink.href = "/register";
      regLink.className = "btn btn-primary btn-sm";
      regLink.textContent = "Get Started";
      slot.append(loginLink, regLink);
    }
  }

  function initNavbar() {
    const toggle = document.getElementById("navToggle");
    const wrap = document.getElementById("navWrap");
    if (toggle && wrap) {
      toggle.addEventListener("click", () => wrap.classList.toggle("open"));
    }

    const themeBtn = document.getElementById("themeToggle");
    function syncThemeIcon() {
      if (!themeBtn) return;
      const isDark = document.documentElement.getAttribute("data-theme") === "dark";
      themeBtn.textContent = isDark ? "☀️" : "🌙";
      themeBtn.title = isDark ? "Switch to light mode" : "Switch to dark mode";
    }
    syncThemeIcon();
    themeBtn?.addEventListener("click", () => {
      const isDark = document.documentElement.getAttribute("data-theme") === "dark";
      if (isDark) {
        document.documentElement.removeAttribute("data-theme");
        localStorage.setItem("carepulse_theme", "light");
      } else {
        document.documentElement.setAttribute("data-theme", "dark");
        localStorage.setItem("carepulse_theme", "dark");
      }
      syncThemeIcon();
    });
  }

  /* ── Home Live Preview Quick Try ────────────────────────────────────── */
  function initHomePage() {
    const tryForm = document.getElementById("homeTryForm");
    const tryInput = document.getElementById("homeTryInput");
    if (!tryForm || !tryInput) return;
    tryForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = tryInput.value.trim();
      window.location.href = q ? `/chat?q=${encodeURIComponent(q)}` : "/chat";
    });
  }

  /* ── Chatbot Page ───────────────────────────────────────────────────── */
  function initChatPage() {
    const messagesEl = document.getElementById("chatMessages");
    const inputEl = document.getElementById("chatInput");
    const sendBtn = document.getElementById("chatSendBtn");
    const clearBtn = document.getElementById("chatClearBtn");
    const exportBtn = document.getElementById("chatExportBtn");
    const voiceBtn = document.getElementById("chatVoiceBtn");
    const emergencyBanner = document.getElementById("emergencyBanner");
    const scrollBtn = document.getElementById("scrollBottomBtn");
    const charCount = document.getElementById("chatCharCount");
    if (!messagesEl || !inputEl || !sendBtn) return;

    function updateCharCount() {
      if (!charCount) return;
      const len = inputEl.value.length;
      charCount.textContent = `${len}/1000`;
      charCount.classList.toggle("warn", len >= 850);
    }
    inputEl.addEventListener("input", updateCharCount);

    messagesEl.addEventListener("scroll", () => {
      if (!scrollBtn) return;
      const dist = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight;
      scrollBtn.classList.toggle("visible", dist > 120);
    });
    scrollBtn?.addEventListener("click", scrollBottom);

    function scrollBottom() {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }

    function updateSidebar(meta) {
      if (meta?.symptoms?.length) {
        meta.symptoms.forEach((s) => state.detectedSymptoms.set(s.name, s));
      }
      if (meta?.triage) state.lastTriage = meta.triage;
      if (meta?.recommended_specialty) state.lastSpecialty = meta.recommended_specialty;

      const symEl = document.getElementById("sidebarSymptoms");
      if (symEl) {
        symEl.innerHTML = "";
        if (state.detectedSymptoms.size === 0) {
          symEl.innerHTML = `<span style="font-size:0.84rem;color:var(--text-soft)">No symptoms detected yet. Describe how you feel to start triage.</span>`;
        } else {
          state.detectedSymptoms.forEach((s) => {
            const pill = document.createElement("span");
            pill.className = `badge ${s.severity === "emergency" ? "badge-emergency" : s.severity === "moderate" ? "badge-urgent" : "badge-routine"}`;
            pill.textContent = s.name;
            symEl.appendChild(pill);
          });
        }
      }

      const triageEl = document.getElementById("sidebarTriage");
      if (triageEl) {
        triageEl.className = `badge ${triageBadgeClass(state.lastTriage)}`;
        triageEl.textContent = state.lastTriage.toUpperCase();
      }

      const specEl = document.getElementById("sidebarSpecialty");
      if (specEl) specEl.textContent = state.lastSpecialty;

      if (emergencyBanner) {
        if (meta?.is_emergency || state.lastTriage === "emergency") {
          emergencyBanner.classList.add("visible");
        }
      }
    }

    function appendMessage(sender, text, meta = {}) {
      const row = document.createElement("div");
      row.className = `msg-row ${sender}${meta.triage === "emergency" ? " emergency" : ""}`;

      const avatar = document.createElement("div");
      avatar.className = "msg-avatar";
      avatar.textContent = sender === "bot" ? "CP" : "You";

      const content = document.createElement("div");

      const bubble = document.createElement("div");
      bubble.className = "msg-bubble";
      bubble.innerHTML = renderSafeRichText(text);
      content.appendChild(bubble);

      if (sender === "bot") {
        const metaRow = document.createElement("div");
        metaRow.className = "msg-meta";
        if (meta.triage) {
          const tb = document.createElement("span");
          tb.className = `badge ${triageBadgeClass(meta.triage)}`;
          tb.textContent = meta.triage;
          metaRow.appendChild(tb);
        }
        if (meta.intent && meta.intent !== "empty") {
          const ib = document.createElement("span");
          ib.className = "badge badge-neutral";
          ib.textContent = meta.intent.replaceAll("_", " ");
          metaRow.appendChild(ib);
        }
        if (typeof meta.confidence === "number" && meta.confidence > 0) {
          const cb = document.createElement("span");
          cb.textContent = `${Math.round(meta.confidence * 100)}% match`;
          metaRow.appendChild(cb);
        }
        const tm = document.createElement("span");
        tm.textContent = formatTime(meta.created_at);
        metaRow.appendChild(tm);

        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "copy-msg-btn";
        copyBtn.textContent = "Copy";
        copyBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(text.replace(/\*\*/g, ""));
            copyBtn.textContent = "Copied!";
            setTimeout(() => { copyBtn.textContent = "Copy"; }, 1400);
          } catch {
            showToast("Copy unavailable in this browser context.");
          }
        });
        metaRow.appendChild(copyBtn);
        content.appendChild(metaRow);

        if (meta.action || (meta.follow_ups && meta.follow_ups.length)) {
          const actions = document.createElement("div");
          actions.className = "msg-actions";
          if (meta.action && meta.action.href) {
            const a = document.createElement("a");
            a.href = meta.action.href;
            a.className = "btn btn-primary btn-sm";
            a.textContent = meta.action.label;
            actions.appendChild(a);
          }
          (meta.follow_ups || []).slice(0, 3).forEach((q) => {
            const chip = document.createElement("button");
            chip.type = "button";
            chip.className = "chip";
            chip.textContent = q;
            chip.addEventListener("click", () => sendMessage(q));
            actions.appendChild(chip);
          });
          content.appendChild(actions);
        }
      } else {
        const metaRow = document.createElement("div");
        metaRow.className = "msg-meta";
        metaRow.textContent = formatTime(meta.created_at);
        content.appendChild(metaRow);
      }

      row.append(avatar, content);
      messagesEl.appendChild(row);
      scrollBottom();
    }

    function appendTyping() {
      const row = document.createElement("div");
      row.className = "msg-row bot";
      row.id = "typingIndicator";
      row.innerHTML = `<div class="msg-avatar">CP</div><div class="msg-bubble"><span class="typing-dots"><span></span><span></span><span></span></span></div>`;
      messagesEl.appendChild(row);
      scrollBottom();
    }

    function removeTyping() {
      document.getElementById("typingIndicator")?.remove();
    }

    function renderWelcome() {
      appendMessage(
        "bot",
        "Hello! I'm **CarePulse AI**, your 24×7 healthcare assistant. Describe your symptoms, ask a first-aid question, check chronic-care guidance, or book a specialist appointment.\n\n*Note: I provide general informational support and cannot replace a licensed physician.*",
        {
          triage: "info",
          intent: "greeting",
          confidence: 1.0,
          follow_ups: [
            "I have a fever and headache",
            "First aid for burns",
            "Diabetes diet tips",
            "Show available doctors",
          ],
        }
      );
    }

    async function loadHistory() {
      try {
        const data = await apiFetch("/api/history");
        messagesEl.innerHTML = "";
        if (!data.messages || data.messages.length === 0) {
          renderWelcome();
        } else {
          data.messages.forEach((m) => {
            appendMessage(m.sender, m.message, {
              intent: m.intent,
              triage: m.triage,
              confidence: m.confidence,
              symptoms: m.symptoms,
              recommended_specialty: m.specialty,
              created_at: m.created_at,
            });
            if (m.sender === "bot") {
              updateSidebar({
                symptoms: m.symptoms,
                triage: m.triage,
                recommended_specialty: m.specialty,
                is_emergency: m.triage === "emergency",
              });
            }
          });
        }
      } catch {
        renderWelcome();
      }
    }

    async function sendMessage(overrideText) {
      const text = (overrideText ?? inputEl.value).trim();
      if (!text) return;
      inputEl.value = "";
      updateCharCount();
      sendBtn.disabled = true;
      appendMessage("user", text);
      appendTyping();

      try {
        const reply = await apiFetch("/api/chat", {
          method: "POST",
          body: JSON.stringify({ message: text }),
        });
        removeTyping();
        appendMessage("bot", reply.reply, reply);
        updateSidebar(reply);
      } catch (err) {
        removeTyping();
        appendMessage("bot", `Sorry, I couldn't process that right now: ${err.message}`, { triage: "info" });
      } finally {
        sendBtn.disabled = false;
        inputEl.focus();
      }
    }

    sendBtn.addEventListener("click", () => sendMessage());
    inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    });

    document.querySelectorAll("[data-prompt]").forEach((btn) => {
      btn.addEventListener("click", () => sendMessage(btn.getAttribute("data-prompt")));
    });

    if (clearBtn) {
      clearBtn.addEventListener("click", async () => {
        await apiFetch("/api/history", { method: "DELETE" });
        state.detectedSymptoms.clear();
        state.lastTriage = "info";
        state.lastSpecialty = "General Physician";
        if (emergencyBanner) emergencyBanner.classList.remove("visible");
        messagesEl.innerHTML = "";
        updateSidebar({ triage: "info", recommended_specialty: "General Physician", symptoms: [] });
        renderWelcome();
        showToast("Conversation cleared.");
      });
    }

    if (exportBtn) {
      exportBtn.addEventListener("click", async () => {
        const data = await apiFetch("/api/history");
        const lines = (data.messages || []).map(
          (m) => `[${m.created_at}] ${m.sender.toUpperCase()}: ${m.message.replace(/\*\*/g, "")}`
        );
        const blob = new Blob([lines.join("\n\n") || "No messages."], { type: "text/plain" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "carepulse-chat-transcript.txt";
        a.click();
        URL.revokeObjectURL(url);
        showToast("Transcript downloaded.");
      });
    }

    // Optional Voice Input (Web Speech API)
    if (voiceBtn) {
      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRec) {
        voiceBtn.style.display = "none";
      } else {
        const rec = new SpeechRec();
        rec.lang = "en-US";
        rec.interimResults = false;
        rec.onresult = (e) => {
          const transcript = e.results[0][0].transcript;
          inputEl.value = transcript;
          sendMessage(transcript);
        };
        rec.onend = () => {
          state.listening = false;
          voiceBtn.classList.remove("voice-active");
          voiceBtn.title = "Voice input";
        };
        voiceBtn.addEventListener("click", () => {
          if (state.listening) {
            rec.stop();
          } else {
            state.listening = true;
            voiceBtn.classList.add("voice-active");
            voiceBtn.title = "Listening...";
            rec.start();
          }
        });
      }
    }

    loadHistory().then(() => {
      const params = new URLSearchParams(window.location.search);
      const q = params.get("q");
      if (q) {
        sendMessage(q);
        window.history.replaceState({}, "", "/chat");
      }
    });
  }

  /* ── Specialists & Appointments Page ────────────────────────────────── */
  function initAppointmentsPage() {
    const grid = document.getElementById("doctorsGrid");
    const specFilter = document.getElementById("specialtyFilter");
    const searchInput = document.getElementById("doctorSearch");
    const apptBody = document.getElementById("appointmentsTableBody");
    const modal = document.getElementById("bookingModal");
    const bookingForm = document.getElementById("bookingForm");
    if (!grid || !bookingForm) return;

    function openBooking(doc) {
      document.getElementById("bookDoctorId").value = doc.id;
      document.getElementById("bookDoctorLabel").textContent = `${doc.name} — ${doc.specialty} (₹${doc.fee})`;
      const dateEl = document.getElementById("bookDate");
      if (dateEl && !dateEl.value) {
        dateEl.value = new Date().toISOString().split("T")[0];
      }
      if (state.user) {
        document.getElementById("bookName").value = state.user.full_name || "";
        document.getElementById("bookEmail").value = state.user.email || "";
        document.getElementById("bookPhone").value = state.user.phone || "";
      }
      document.getElementById("bookingAlert")?.classList.remove("visible");
      modal.classList.add("open");
    }

    document.getElementById("closeBookingModal")?.addEventListener("click", () => modal.classList.remove("open"));
    modal?.addEventListener("click", (e) => {
      if (e.target === modal) modal.classList.remove("open");
    });

    function renderDoctors() {
      const spec = specFilter?.value || "All";
      const q = (searchInput?.value || "").toLowerCase().trim();
      const filtered = state.doctors.filter((d) => {
        const matchSpec = spec === "All" || d.specialty === spec;
        const matchQ = !q || d.name.toLowerCase().includes(q) || d.specialty.toLowerCase().includes(q) || d.qualifications.toLowerCase().includes(q);
        return matchSpec && matchQ;
      });
      grid.innerHTML = "";
      if (!filtered.length) {
        grid.innerHTML = `<div class="card"><p style="color:var(--text-muted);margin:0;">No specialists match your search.</p></div>`;
        return;
      }
      filtered.forEach((doc) => {
        const initials = doc.name.replace(/^Dr\.\s*/, "").split(" ").map((p) => p[0]).slice(0, 2).join("");
        const card = document.createElement("div");
        card.className = "card doctor-card";
        card.innerHTML = `
          <div class="doctor-head">
            <div class="doc-initials">${escapeHtml(initials)}</div>
            <div>
              <h3>${escapeHtml(doc.name)}</h3>
              <div class="badge badge-info">${escapeHtml(doc.specialty)}</div>
            </div>
          </div>
          <div class="doctor-meta">${escapeHtml(doc.qualifications)} · ${doc.experience_years} yrs exp</div>
          <div class="doctor-meta">⭐ ${doc.rating} · ${escapeHtml(doc.availability)}</div>
          <div class="doctor-meta">Next slot: <strong>${escapeHtml(doc.next_slot)}</strong></div>
          <div class="doctor-footer">
            <strong>₹${doc.fee} <span style="font-weight:400;color:var(--text-soft);font-size:0.8rem">consult</span></strong>
          </div>
        `;
        const btn = document.createElement("button");
        btn.className = "btn btn-primary btn-sm";
        btn.textContent = "Book Slot";
        btn.addEventListener("click", () => openBooking(doc));
        card.querySelector(".doctor-footer").appendChild(btn);
        grid.appendChild(card);
      });
    }

    async function loadDoctors() {
      const data = await apiFetch("/api/doctors");
      state.doctors = data.doctors || [];
      state.specialties = data.specialties || [];
      if (specFilter && specFilter.options.length <= 1) {
        state.specialties.forEach((s) => {
          const opt = document.createElement("option");
          opt.value = s;
          opt.textContent = s;
          specFilter.appendChild(opt);
        });
      }
      renderDoctors();
    }

    async function loadAppointments() {
      if (!apptBody) return;
      const data = await apiFetch("/api/appointments");
      const list = data.appointments || [];
      apptBody.innerHTML = "";
      if (!list.length) {
        apptBody.innerHTML = `<tr><td colspan="6" style="color:var(--text-soft);text-align:center;">No appointments scheduled yet.</td></tr>`;
        return;
      }
      list.forEach((a) => {
        const tr = document.createElement("tr");
        const badgeCls = a.status === "Confirmed" ? "badge-routine" : "badge-neutral";
        tr.innerHTML = `
          <td><strong>${escapeHtml(a.id)}</strong></td>
          <td>${escapeHtml(a.patient_name)}</td>
          <td>${escapeHtml(a.doctor_name)}<br><small style="color:var(--text-soft)">${escapeHtml(a.specialty)}</small></td>
          <td>${escapeHtml(a.appt_date)} · ${escapeHtml(a.appt_time)}</td>
          <td><span class="badge ${badgeCls}">${escapeHtml(a.status)}</span></td>
          <td></td>
        `;
        if (a.status === "Confirmed") {
          const cancelBtn = document.createElement("button");
          cancelBtn.className = "btn btn-danger btn-sm";
          cancelBtn.textContent = "Cancel";
          cancelBtn.addEventListener("click", async () => {
            await apiFetch(`/api/appointments/${encodeURIComponent(a.id)}/cancel`, { method: "POST" });
            showToast(`Appointment ${a.id} cancelled.`);
            loadAppointments();
          });
          tr.lastElementChild.appendChild(cancelBtn);
        }
        apptBody.appendChild(tr);
      });
    }

    specFilter?.addEventListener("change", renderDoctors);
    searchInput?.addEventListener("input", renderDoctors);

    bookingForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const alertBox = document.getElementById("bookingAlert");
      alertBox.className = "alert";
      const payload = {
        doctor_id: document.getElementById("bookDoctorId").value,
        patient_name: document.getElementById("bookName").value.trim(),
        patient_email: document.getElementById("bookEmail").value.trim(),
        patient_phone: document.getElementById("bookPhone").value.trim(),
        appt_date: document.getElementById("bookDate").value,
        appt_time: document.getElementById("bookTime").value,
        reason: document.getElementById("bookReason").value.trim(),
      };
      try {
        const res = await apiFetch("/api/appointments", { method: "POST", body: JSON.stringify(payload) });
        modal.classList.remove("open");
        bookingForm.reset();
        showToast(`Confirmed! Booking ID: ${res.appointment.id}`);
        loadAppointments();
      } catch (err) {
        alertBox.textContent = err.message;
        alertBox.className = "alert alert-error visible";
      }
    });

    loadDoctors();
    loadAppointments();
  }

  /* ── Analytics Dashboard Page ───────────────────────────────────────── */
  function initDashboardPage() {
    const kpiRoot = document.getElementById("kpiSessions");
    if (!kpiRoot) return;

    function renderBars(elId, items) {
      const el = document.getElementById(elId);
      if (!el) return;
      el.innerHTML = "";
      if (!items || !items.length) {
        el.innerHTML = `<p style="color:var(--text-soft);font-size:0.88rem;margin:0;">No data recorded yet.</p>`;
        return;
      }
      const maxVal = Math.max(...items.map((i) => i.count), 1);
      items.forEach((item) => {
        const pct = Math.round((item.count / maxVal) * 100);
        const row = document.createElement("div");
        row.className = "bar-row";
        row.innerHTML = `
          <span>${escapeHtml(item.label)}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
          <strong style="text-align:right">${item.count}</strong>
        `;
        el.appendChild(row);
      });
    }

    async function loadStats() {
      const stats = await apiFetch("/api/stats");
      document.getElementById("kpiSessions").textContent = stats.total_sessions;
      document.getElementById("kpiMessages").textContent = stats.total_messages;
      document.getElementById("kpiAppointments").textContent = stats.total_appointments;
      document.getElementById("kpiConfidence").textContent = `${stats.avg_confidence}%`;
      document.getElementById("kpiEmergencies").textContent = stats.emergency_alerts;
      document.getElementById("kpiIntents").textContent = stats.total_intents;

      renderBars("categoryChart", stats.category_distribution);
      renderBars("symptomChart", stats.top_symptoms);

      const tb = stats.triage_breakdown || {};
      const triageItems = [
        { label: "Emergency", count: tb.emergency || 0 },
        { label: "Urgent", count: tb.urgent || 0 },
        { label: "Routine", count: tb.routine || 0 },
        { label: "Info", count: tb.info || 0 },
      ];
      renderBars("triageChart", triageItems);

      const body = document.getElementById("recentTableBody");
      if (body) {
        body.innerHTML = "";
        (stats.recent_interactions || []).forEach((r) => {
          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td>${escapeHtml(r.intent || "—")}</td>
            <td>${escapeHtml(r.category || "—")}</td>
            <td><span class="badge ${triageBadgeClass(r.triage)}">${escapeHtml(r.triage)}</span></td>
            <td>${r.confidence ? `${Math.round(r.confidence * 100)}%` : "—"}</td>
            <td>${escapeHtml(formatTime(r.created_at))}</td>
          `;
          body.appendChild(tr);
        });
      }
    }

    loadStats();
    document.getElementById("refreshStatsBtn")?.addEventListener("click", () => {
      loadStats();
      showToast("Analytics refreshed.");
    });
  }

  /* ── FAQ Page ───────────────────────────────────────────────────────── */
  function initFaqPage() {
    const list = document.getElementById("faqList");
    const search = document.getElementById("faqSearch");
    const cat = document.getElementById("faqCategory");
    if (!list) return;

    async function loadFaq() {
      const q = search?.value.trim() || "";
      const c = cat?.value || "All";
      const data = await apiFetch(`/api/faq?q=${encodeURIComponent(q)}&category=${encodeURIComponent(c)}`);
      if (cat && cat.options.length <= 1) {
        (data.categories || []).forEach((cg) => {
          const opt = document.createElement("option");
          opt.value = cg;
          opt.textContent = cg;
          cat.appendChild(opt);
        });
      }
      list.innerHTML = "";
      if (!data.items?.length) {
        list.innerHTML = `<div class="card"><p style="margin:0;color:var(--text-muted)">No matching health topics found.</p></div>`;
        return;
      }
      data.items.forEach((item, idx) => {
        const d = document.createElement("details");
        d.className = "faq-item";
        if (idx === 0 && !q) d.open = true;
        d.innerHTML = `
          <summary>
            <span>${escapeHtml(item.question)}</span>
            <span class="badge ${triageBadgeClass(item.triage)}">${escapeHtml(item.category)}</span>
          </summary>
          <div class="faq-body">
            <div>${renderSafeRichText(item.answer)}</div>
            <div style="margin-top:0.75rem;display:flex;gap:0.6rem;flex-wrap:wrap;align-items:center;">
              <span class="badge badge-neutral">Specialist: ${escapeHtml(item.specialty)}</span>
              <a class="btn btn-secondary btn-sm" href="/chat?q=${encodeURIComponent(item.question)}">Ask AI Chatbot</a>
            </div>
          </div>
        `;
        list.appendChild(d);
      });
    }

    search?.addEventListener("input", loadFaq);
    cat?.addEventListener("change", loadFaq);
    loadFaq();
  }

  /* ── Auth Pages ─────────────────────────────────────────────────────── */
  function initAuthForms() {
    const loginForm = document.getElementById("loginForm");
    if (loginForm) {
      loginForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const alertBox = document.getElementById("authAlert");
        alertBox.className = "alert";
        try {
          const res = await apiFetch("/api/login", {
            method: "POST",
            body: JSON.stringify({
              email: document.getElementById("email").value.trim(),
              password: document.getElementById("password").value,
            }),
          });
          showToast(`Welcome back, ${res.user.full_name}!`);
          window.location.href = "/chat";
        } catch (err) {
          alertBox.textContent = err.message;
          alertBox.className = "alert alert-error visible";
        }
      });

      document.getElementById("fillDemoBtn")?.addEventListener("click", () => {
        document.getElementById("email").value = "demo@carepulse.health";
        document.getElementById("password").value = "CarePulse@123";
      });
    }

    const regForm = document.getElementById("registerForm");
    if (regForm) {
      regForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const alertBox = document.getElementById("authAlert");
        alertBox.className = "alert";
        try {
          await apiFetch("/api/register", {
            method: "POST",
            body: JSON.stringify({
              full_name: document.getElementById("fullName").value.trim(),
              email: document.getElementById("email").value.trim(),
              phone: document.getElementById("phone").value.trim(),
              password: document.getElementById("password").value,
            }),
          });
          showToast("Account created! Redirecting to CarePulse AI...");
          window.location.href = "/chat";
        } catch (err) {
          alertBox.textContent = err.message;
          alertBox.className = "alert alert-error visible";
        }
      });
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    initNavbar();
    loadCurrentUser();
    const page = document.body.dataset.page;
    if (page === "home") initHomePage();
    if (page === "chat") initChatPage();
    if (page === "appointments") initAppointmentsPage();
    if (page === "dashboard") initDashboardPage();
    if (page === "faq") initFaqPage();
    if (page === "login" || page === "register") initAuthForms();
  });
})();
