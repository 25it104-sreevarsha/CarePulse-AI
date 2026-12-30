"""Pure-Python NLP Healthcare Intent & Triage Engine.

Features:
- Loads structured healthcare intents, synonyms, symptom catalog & emergency flags from intent.json.
- Text normalization, punctuation cleanup, synonym expansion, lightweight suffix stemming.
- Weighted unigram + bigram + TF-IDF-style scoring with fuzzy token matching for typo resilience.
- Immediate emergency red-flag detection that prioritizes urgent safety guidance.
- Symptom extraction & recommended specialist routing.
"""

from __future__ import annotations

import json
import math
import random
import re
from collections import Counter
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any

STOPWORDS = {
    "a", "an", "the", "is", "am", "are", "was", "were", "be", "been",
    "to", "of", "in", "on", "at", "for", "with", "by", "from", "as",
    "that", "this", "it", "my", "me", "i", "we", "you", "your", "our",
    "and", "or", "but", "very", "really", "just", "some", "having", "have",
    "has", "had", "do", "does", "did", "can", "could", "would", "should",
}


class HealthcareChatbotEngine:
    """Zero-external-dependency NLP engine backed by intent.json."""

    def __init__(self, intent_path: str | Path) -> None:
        self.intent_path = Path(intent_path)
        self.data: dict[str, Any] = {}
        self.intents: list[dict[str, Any]] = []
        self.doctors: list[dict[str, Any]] = []
        self.emergency_keywords: list[str] = []
        self.synonyms: dict[str, str] = {}
        self.symptoms_catalog: list[dict[str, Any]] = []
        self._idf: dict[str, float] = {}
        self._intent_vectors: list[tuple[dict[str, Any], list[set[str]], list[set[str]]]] = []
        self.reload()

    def reload(self) -> None:
        with self.intent_path.open("r", encoding="utf-8") as f:
            self.data = json.load(f)

        self.intents = self.data.get("intents", [])
        self.doctors = self.data.get("doctors", [])
        self.emergency_keywords = [k.lower() for k in self.data.get("emergency_keywords", [])]
        self.synonyms = {k.lower(): v.lower() for k, v in self.data.get("synonyms", {}).items()}
        self.symptoms_catalog = self.data.get("symptoms_catalog", [])
        self._build_index()

    @staticmethod
    def _clean(text: str) -> str:
        text = text.lower().strip()
        text = re.sub(r"[^a-z0-9\s']", " ", text)
        return re.sub(r"\s+", " ", text).strip()

    @staticmethod
    def _stem(token: str) -> str:
        if len(token) <= 3:
            return token
        for suffix in ("ing", "ies", "ied", "ness", "ment", "tion", "ed", "es", "s"):
            if token.endswith(suffix) and len(token) - len(suffix) >= 3:
                if suffix == "ies":
                    return token[:-3] + "y"
                return token[: -len(suffix)]
        return token

    def normalize(self, text: str) -> tuple[str, list[str], set[str]]:
        cleaned = self._clean(text)
        for src, dst in self.synonyms.items():
            if " " in src and src in cleaned:
                cleaned = cleaned.replace(src, dst)
        raw_tokens = cleaned.split()
        tokens: list[str] = []
        for tok in raw_tokens:
            if tok in self.synonyms:
                mapped = self.synonyms[tok].split()
                tokens.extend(mapped)
            else:
                tokens.append(tok)
        meaningful = [self._stem(t) for t in tokens if t not in STOPWORDS]
        if not meaningful:
            meaningful = [self._stem(t) for t in tokens]
        bigrams = {f"{tokens[i]}_{tokens[i + 1]}" for i in range(len(tokens) - 1)}
        return cleaned, meaningful, bigrams

    def _build_index(self) -> None:
        df: Counter[str] = Counter()
        self._intent_vectors = []
        for intent in self.intents:
            pattern_tokens: list[set[str]] = []
            pattern_bigrams: list[set[str]] = []
            intent_terms: set[str] = set()
            for pat in intent.get("patterns", []):
                _, toks, bigs = self.normalize(pat)
                tset = set(toks)
                pattern_tokens.append(tset)
                pattern_bigrams.append(bigs)
                intent_terms.update(tset)
            for term in intent_terms:
                df[term] += 1
            self._intent_vectors.append((intent, pattern_tokens, pattern_bigrams))

        total_docs = max(len(self.intents), 1)
        self._idf = {term: math.log((1 + total_docs) / (1 + count)) + 1.0 for term, count in df.items()}

    def _token_similarity(self, a: str, b: str) -> float:
        if a == b:
            return 1.0
        if len(a) >= 4 and len(b) >= 4:
            ratio = SequenceMatcher(None, a, b).ratio()
            if ratio >= 0.80:
                return ratio * 0.9
        return 0.0

    def extract_symptoms(self, text: str) -> list[dict[str, str]]:
        cleaned = self._clean(text)
        found: list[dict[str, str]] = []
        seen: set[str] = set()
        for item in self.symptoms_catalog:
            name = item["name"]
            if name in seen:
                continue
            for kw in item.get("keywords", []):
                if re.search(r"\b" + re.escape(kw.lower()) + r"\b", cleaned):
                    found.append({
                        "name": name,
                        "specialty": item.get("specialty", "General Physician"),
                        "severity": item.get("severity", "low"),
                    })
                    seen.add(name)
                    break
        return found

    def detect_emergency(self, text: str) -> bool:
        cleaned = self._clean(text)
        for kw in self.emergency_keywords:
            if kw in cleaned:
                return True
        return False

    def respond(self, message: str) -> dict[str, Any]:
        cleaned, user_tokens, user_bigrams = self.normalize(message)
        if not cleaned:
            return {
                "reply": "Please enter a health question or describe your symptoms so I can assist you.",
                "intent": "empty",
                "category": "General",
                "triage": "info",
                "confidence": 0.0,
                "is_emergency": False,
                "symptoms": [],
                "recommended_specialty": "General Physician",
                "follow_ups": [
                    "I have a fever and headache",
                    "First aid for burns",
                    "Show available doctors",
                ],
                "action": None,
            }

        symptoms = self.extract_symptoms(message)
        is_emergency = self.detect_emergency(message) or any(s["severity"] == "emergency" for s in symptoms)

        best_intent: dict[str, Any] | None = None
        best_score = 0.0
        user_token_set = set(user_tokens)

        for intent, pat_token_sets, pat_bigrams in self._intent_vectors:
            if is_emergency and intent.get("triage") != "emergency":
                continue
            intent_best = 0.0
            for pat_raw, p_tokens, p_bigs in zip(intent.get("patterns", []), pat_token_sets, pat_bigrams):
                pat_clean = self._clean(pat_raw)
                if cleaned == pat_clean:
                    intent_best = 1.0
                    break
                if len(pat_clean) >= 4 and re.search(r"\b" + re.escape(pat_clean) + r"\b", cleaned):
                    intent_best = max(intent_best, 0.92)

                if not p_tokens:
                    continue

                weighted_hit = 0.0
                weighted_total = 0.0
                for pt in p_tokens:
                    w = self._idf.get(pt, 1.0)
                    weighted_total += w
                    best_match = max((self._token_similarity(pt, ut) for ut in user_token_set), default=0.0)
                    weighted_hit += w * best_match

                recall = weighted_hit / weighted_total if weighted_total else 0.0
                precision = weighted_hit / max(sum(self._idf.get(ut, 1.0) for ut in user_token_set), 1e-6)
                f1_like = (2 * recall * precision) / (recall + precision) if (recall + precision) > 0 else 0.0
                bigram_bonus = 0.12 if (p_bigs & user_bigrams) else 0.0
                score = min(0.99, (0.55 * recall + 0.45 * f1_like) + bigram_bonus)
                if score > intent_best:
                    intent_best = score

            if intent_best > best_score:
                best_score = intent_best
                best_intent = intent

        if best_intent and (best_score >= 0.34 or is_emergency):
            reply = random.choice(best_intent.get("responses", ["I'm here to help."]))
            confidence = round(max(best_score, 0.93 if is_emergency else best_score), 2)
            triage = "emergency" if is_emergency else best_intent.get("triage", "info")
            specialty = (
                symptoms[0]["specialty"]
                if symptoms and best_intent.get("tag") not in {"appointment_booking", "find_doctors"}
                else best_intent.get("specialty", "General Physician")
            )
            return {
                "reply": reply,
                "intent": best_intent.get("tag", "general"),
                "category": best_intent.get("category", "General"),
                "triage": triage,
                "confidence": confidence,
                "is_emergency": is_emergency,
                "symptoms": symptoms,
                "recommended_specialty": specialty,
                "follow_ups": best_intent.get("follow_ups", []),
                "action": best_intent.get("action"),
            }

        if symptoms:
            names = ", ".join(s["name"] for s in symptoms)
            spec = symptoms[0]["specialty"]
            triage = "urgent" if any(s["severity"] == "moderate" for s in symptoms) else "routine"
            return {
                "reply": (
                    f"I noted these symptom(s): **{names}**. Based on what you shared, consulting a "
                    f"**{spec}** is a good next step. Meanwhile, stay hydrated, rest, and monitor for worsening signs "
                    "such as high fever, severe pain, or shortness of breath."
                ),
                "intent": "symptom_triage",
                "category": "Symptoms",
                "triage": triage,
                "confidence": 0.62,
                "is_emergency": False,
                "symptoms": symptoms,
                "recommended_specialty": spec,
                "follow_ups": [f"Book a {spec}", "Clinic hours and location", "First aid basics"],
                "action": {"label": "Browse Specialists", "href": "/appointments"},
            }

        return {
            "reply": (
                "I'm not completely sure about that yet. Could you describe your **main symptoms**, how long you've had them, "
                "or pick a topic like *fever, cough, headache, stomach pain, skin rash, diabetes, first aid,* or *booking an appointment*?"
            ),
            "intent": "fallback",
            "category": "General",
            "triage": "info",
            "confidence": round(best_score, 2),
            "is_emergency": False,
            "symptoms": [],
            "recommended_specialty": "General Physician",
            "follow_ups": [
                "I have a fever and headache",
                "First aid for burns",
                "Show available doctors",
                "Emergency helpline numbers",
            ],
            "action": None,
        }

    def get_doctors(self, specialty: str = "", query: str = "") -> list[dict[str, Any]]:
        results = self.doctors
        if specialty and specialty.lower() != "all":
            results = [d for d in results if d["specialty"].lower() == specialty.lower()]
        if query:
            q = query.lower().strip()
            results = [
                d for d in results
                if q in d["name"].lower() or q in d["specialty"].lower() or q in d["qualifications"].lower()
            ]
        return results

    def get_faq_items(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        for intent in self.intents:
            tag = intent.get("tag", "")
            if tag in {"greeting", "goodbye", "thanks", "about_bot"}:
                continue
            items.append({
                "tag": tag,
                "category": intent.get("category", "General"),
                "triage": intent.get("triage", "info"),
                "question": intent.get("patterns", [""])[0].capitalize(),
                "answer": intent.get("responses", [""])[0],
                "specialty": intent.get("specialty", "General Physician"),
                "keywords": intent.get("patterns", [])[:5],
            })
        return items
