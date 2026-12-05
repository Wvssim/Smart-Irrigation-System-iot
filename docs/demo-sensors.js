/*
 * demo-sensors.js
 * ─────────────────────────────────────────────────────────────────────────
 * Simulateur de capteurs 100% client (navigateur), sans backend.
 *
 * Reproduit fidèlement les formes de réponse JSON du vrai backend Flask
 * (backend/app.py, adossé à MongoDB) consommées par le script de
 * index.html : /api/health, /api/latest, /api/history, /api/stats,
 * /api/logic (GET/PUT), /api/analyze, /api/demo/seed.
 *
 * Expose window.simulatorRequest(path, method, body) -> Promise<FakeResponse>
 * où FakeResponse = { ok, status, json: async () => data }, pour remplacer
 * `fetch()` avec un minimum de changements côté UI.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "irrigation_demo_state_v1";
  const MAX_HISTORY = 50;
  const TICK_MS = 5000; // même cadence que REFRESH_MS côté frontend

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }
  function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }
  function nowIso() {
    return new Date().toISOString();
  }

  function defaultLogic() {
    return {
      dry_threshold: 30,
      optimal_min: 45,
      optimal_max: 75,
      wet_threshold: 80,
      auto_irrigation: true
    };
  }

  // Génère un historique de départ plausible, en marche aléatoire bornée,
  // espacé de 10 minutes — comme /api/demo/seed côté backend réel.
  function seedHistory(count) {
    const readings = [];
    let h = randInt(40, 65);
    let t = randInt(18, 26);
    const base = Date.now() - count * 10 * 60 * 1000;
    for (let i = 0; i < count; i++) {
      h = clamp(h + randInt(-5, 5), 15, 90);
      t = clamp(t + randInt(-1, 1), 10, 32);
      readings.push({
        humidity: h,
        temperature: t,
        timestamp: new Date(base + i * 10 * 60 * 1000).toISOString(),
        source: "demo"
      });
    }
    return readings;
  }

  let state = {
    readings: seedHistory(MAX_HISTORY),
    logic: defaultLogic()
  };

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      /* stockage indisponible : on continue en mémoire seule */
    }
  }

  function restore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.readings) && parsed.readings.length && parsed.logic) {
          state = parsed;
        }
      }
    } catch (e) {
      /* ignore un état corrompu, on garde l'état seedé par défaut */
    }
  }

  restore();
  persist();

  // ── Marche aléatoire : avance l'historique à intervalle régulier ───────
  function tick() {
    const last = state.readings[state.readings.length - 1];
    const prevH = last ? last.humidity : randInt(40, 65);
    const prevT = last ? last.temperature : randInt(18, 26);
    const reading = {
      humidity: clamp(prevH + randInt(-4, 4), 5, 98),
      temperature: clamp(prevT + randInt(-1, 1), 8, 38),
      timestamp: nowIso(),
      source: "sensor"
    };
    state.readings.push(reading);
    if (state.readings.length > MAX_HISTORY) state.readings.shift();
    persist();
  }
  setInterval(tick, TICK_MS);

  function computeStats() {
    const values = state.readings.map((r) => r.humidity);
    if (!values.length) return { avg: 0, min: 0, max: 0 };
    const avg = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
    return { avg, min: Math.min(...values), max: Math.max(...values) };
  }

  // Reproduit exactement la logique de décision de backend/app.py analyze_readings()
  function analyze() {
    const latest = state.readings[state.readings.length - 1];
    if (!latest) return { error: "No readings available" };

    const { dry_threshold, optimal_min, optimal_max, wet_threshold } = state.logic;
    const humidity = latest.humidity;
    let status, recommendation, urgency;

    if (humidity < dry_threshold) {
      status = "ALERTE_SECHERESSE";
      recommendation = "Irrigation immédiate recommandée";
      urgency = "CRITIQUE";
    } else if (humidity < optimal_min) {
      status = "SEC";
      recommendation = "Irrigation recommandée";
      urgency = "HAUTE";
    } else if (humidity <= optimal_max) {
      status = "OPTIMAL";
      recommendation = "Aucune action requise";
      urgency = "BASSE";
    } else if (humidity <= wet_threshold) {
      status = "HUMIDE";
      recommendation = "Attendre avant irrigation";
      urgency = "BASSE";
    } else {
      status = "TRES_HUMIDE";
      recommendation = "Trop d'eau - vérifier le système";
      urgency = "MOYENNE";
    }

    return {
      current_humidity: humidity,
      status,
      recommendation,
      urgency,
      thresholds: {
        dry: dry_threshold,
        optimal_min,
        optimal_max,
        wet: wet_threshold
      },
      timestamp: latest.timestamp
    };
  }

  function seedDemo() {
    state.readings = seedHistory(MAX_HISTORY);
    persist();
    return { inserted: state.readings.length, message: "Demo data seeded successfully" };
  }

  function ok(data) {
    return { ok: true, status: 200, json: async () => data };
  }
  function notFound(data) {
    return { ok: false, status: 404, json: async () => data };
  }
  function serverError(data) {
    return { ok: false, status: 500, json: async () => data };
  }

  // ── Point d'entrée : imite fetch() pour chaque route /api/* supportée ──
  async function simulatorRequest(path, method, body) {
    // Petite latence simulée pour un rendu réaliste (spinners, etc.)
    await new Promise((res) => setTimeout(res, 40 + Math.random() * 110));

    method = (method || "GET").toUpperCase();

    try {
      if (path === "/health" && method === "GET") {
        return ok({ status: "ok", db: "simulated", timestamp: nowIso() });
      }

      if (path === "/latest" && method === "GET") {
        const latest = state.readings[state.readings.length - 1];
        if (!latest) return ok({ humidity: 0, timestamp: nowIso() });
        return ok(Object.assign({}, latest));
      }

      if (path === "/history" && method === "GET") {
        // Comme le vrai backend : tri décroissant (plus récent en premier)
        return ok(state.readings.slice().reverse());
      }

      if (path === "/stats" && method === "GET") {
        return ok(computeStats());
      }

      if (path === "/logic" && method === "GET") {
        return ok(Object.assign({}, state.logic));
      }

      if (path === "/logic" && method === "PUT") {
        state.logic = Object.assign({}, state.logic, body || {});
        persist();
        return ok({ modified: 1, message: "Logic updated successfully" });
      }

      if (path === "/analyze" && method === "GET") {
        const result = analyze();
        if (result.error) return notFound(result);
        return ok(result);
      }

      if (path === "/demo/seed" && method === "POST") {
        return ok(seedDemo());
      }

      return notFound({ error: "Endpoint not found" });
    } catch (e) {
      return serverError({ error: String(e && e.message ? e.message : e) });
    }
  }

  window.simulatorRequest = simulatorRequest;
})();
