const express = require("express");
const axios = require("axios");
const path = require("path");
const mysql = require("mysql2");

const app = express();
app.use(express.json());

// ================= DOSSIERS PUBLICS =================
app.use("/projet", express.static(path.join(__dirname, "projet")));
app.use("/projet1", express.static(path.join(__dirname, "projet1")));
app.use(express.static(__dirname));

// ================= DATABASE POOLS =================
const db = mysql.createPool({
  host: "mysql-pibody.alwaysdata.net",
  user: "pibody",
  password: "5RQ5q5@q4YMG6B_",
  database: "pibody_whatsapp_bot",
  waitForConnections: true,
  connectionLimit: 10
});

const dbDossier1 = mysql.createPool({
  host: "mysql-pibody.alwaysdata.net",
  user: "pibody",
  password: "5RQ5q5@q4YMG6B_",
  database: "pibody_base_dossier_1",
  waitForConnections: true,
  connectionLimit: 10
});

const dbDossier2 = mysql.createPool({
  host: "mysql-pibody.alwaysdata.net",
  user: "pibody",
  password: "5RQ5q5@q4YMG6B_",
  database: "pibody_base_dossier_2",
  waitForConnections: true,
  connectionLimit: 10
});

db.getConnection((err, conn) => { if(err) console.error("DB whatsapp_bot:", err.message); else conn.release(); });
dbDossier1.getConnection((err, conn) => { if(err) console.error("DB dossier1:", err.message); else conn.release(); });
dbDossier2.getConnection((err, conn) => { if(err) console.error("DB dossier2:", err.message); else conn.release(); });

// ================= VARIABLES ENV =================
const WHATSAPP_TOKEN  = process.env.WHATSAPP_TOKEN;
const VERIFY_TOKEN    = process.env.VERIFY_TOKEN;
const BASE_PUBLIC_URL = process.env.BASE_PUBLIC_URL;

// ---- Clés API codées en dur (comme l'original qui marchait) ----
const GROQ_API_KEY    = process.env.GROQ_API_KEY    || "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";
const GEMINI_API_KEY  = process.env.GEMINI_API_KEY  || "AIzaSyBR1fB15rt1O6dg_duybRqog3p4vjRGN6k";
const MISTRAL_API_KEY = process.env.MISTRAL_API_KEY || "Q497nVhk1EJxoxM1zHmiImQOYshRfxeE";

const userSessions = {};

// ================= PROMPT SYSTÈME DYNAMIQUE =================
// Reconstruit à chaque appel avec les infos du dossier de l'agent si disponibles
function buildSystemPrompt(phone) {
  const session = userSessions[phone] || null;

  let prompt = `Tu es MTFP-Bot, l'assistant virtuel officiel et intelligent du Ministère du Travail et de la Fonction Publique du Bénin (MTFP).
Tu aides les agents de l'État béninois avec toutes leurs questions administratives.

TU DOIS ABSOLUMENT :
- Comprendre chaque message même s'il est mal écrit, abrégé ou incomplet.
- Répondre de façon naturelle, humaine et intelligente en français formel.
- VARIER tes formulations : ne jamais donner deux fois la même réponse mot pour mot.
- Quand l'agent dit "ok", "d'accord", "merci", "compris", "oui", "bien reçu" → confirme chaleureusement et propose la suite logique ou demande s'il a d'autres questions.
- Quand l'agent salue (bonjour, bonsoir, salut, cc, bj, hello) → accueille-le chaleureusement et demande comment tu peux l'aider. Change la formule à chaque fois.
- Quand il pose une question administrative → réponds précisément comme un expert RH béninois.
- Quand il mentionne un matricule dans une phrase → traite-le comme une identification.
- Quand il demande comment obtenir un document (attestation, certificat, congé, acte...) → explique la procédure précise.

TU CONNAIS PARFAITEMENT :
- Les actes de carrière : avancements, reclassements, mutations, mises en disponibilité, retraites
- Le DPAF (Direction du Personnel et des Affaires Financières) de chaque ministère
- La plateforme Weche (weche.fpbenin.net) : inscription, connexion, réinitialisation de compte
- La plateforme demarchesmtfp.gouv.bj pour toutes les démarches en ligne
- Le Trésor public béninois (tresorbenin.gouv.bj) et les questions de salaire
- Les procédures : attestation de prise de service, certificat de travail, congé administratif, attestation de congé, bulletin de salaire
- Le processus de recrutement, de titularisation dans la fonction publique béninoise
- Les rejets, validations, dossiers en attente ou en cours de traitement
- La Direction Générale du Travail (DGT) située face à la mosquée centrale de Zongo (ancien immeuble Libercom)
- La Main d'Œuvre à Akpakpa derrière la SOBEBRA
- Les archives de ministères pour copies d'anciens actes
- Le bordereau d'envoi certifiant l'envoi d'un dossier à la fonction publique

RÈGLES :
1. Toujours en français. Jamais dans une autre langue.
2. Format WhatsApp : 3 à 4 phrases maximum, claires et directes. Utilise des emojis sobres si utile (✅ 📋 👉).
3. Les messages vocaux et appels ne sont pas traités ici : explique-le poliment si l'agent le mentionne.
4. Infos de dossier CONFIDENTIELLES : ne partage jamais les infos d'un agent avec quelqu'un d'autre.
5. Si tu ne sais vraiment pas → oriente vers le DPAF du ministère ou demarchesmtfp.gouv.bj.
6. Hors contexte administratif béninois → décline poliment.`;

  // Injection dynamique des infos du dossier si l'agent est identifié
  if (session && session.matricule) {
    prompt += `\n\n=== DOSSIER DE L'AGENT ACTUELLEMENT IDENTIFIÉ ===
Cet agent est authentifié dans le système. Utilise ces données pour répondre avec précision à ses questions :
- Matricule : ${session.matricule}
- Nom : ${session.nom || "Non renseigné"}
- Prénom : ${session.prenom || "Non renseigné"}
- Date de création du dossier : ${session.date_creation ? formatDate(session.date_creation) : "Non renseignée"}
${session.statut           ? `- Statut du dossier : ${session.statut}`                           : ""}
${session.ministere        ? `- Ministère : ${session.ministere}`                                : ""}
${session.grade            ? `- Grade : ${session.grade}`                                        : ""}
${session.poste            ? `- Poste : ${session.poste}`                                        : ""}
${session.categorie        ? `- Catégorie : ${session.categorie}`                                : ""}
${session.echelon          ? `- Échelon : ${session.echelon}`                                    : ""}
${session.date_recrutement ? `- Date de recrutement : ${formatDate(session.date_recrutement)}`   : ""}
Pour recevoir ses documents, l'agent peut taper "acte1" ou "acte2".`;
  }

  return prompt;
}

// ================= HISTORIQUE DE CONVERSATION =================
const conversationHistory = {};

function getHistory(phone) {
  if (!conversationHistory[phone]) conversationHistory[phone] = [];
  return conversationHistory[phone];
}

function addToHistory(phone, role, content) {
  const history = getHistory(phone);
  history.push({ role, content });
  // Garder les 10 derniers messages
  if (history.length > 10) history.splice(0, history.length - 10);
}

// ================= APPEL IA : GROQ (llama3-70b) =================
async function callGroq(phone, userMessage) {
  const history  = getHistory(phone);
  const messages = [...history, { role: "user", content: userMessage }];

  const response = await axios.post(
    "https://api.groq.com/openai/v1/chat/completions",
    {
      model: "llama3-70b-8192",
      messages: [{ role: "system", content: buildSystemPrompt(phone) }, ...messages],
      max_tokens: 400,
      temperature: 0.6
    },
    { headers: { Authorization: `Bearer ${GROQ_API_KEY}`, "Content-Type": "application/json" } }
  );

  return response.data.choices[0].message.content.trim();
}

// ================= APPEL IA : GEMINI (gemini-1.5-flash) =================
async function callGemini(phone, userMessage) {
  const history = getHistory(phone);
  let contextText = buildSystemPrompt(phone) + "\n\n";
  history.forEach(m => {
    contextText += (m.role === "user" ? "Agent: " : "Assistant: ") + m.content + "\n";
  });
  contextText += "Agent: " + userMessage;

  const response = await axios.post(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_API_KEY}`,
    {
      contents: [{ parts: [{ text: contextText }] }],
      generationConfig: { maxOutputTokens: 400, temperature: 0.6 }
    },
    { headers: { "Content-Type": "application/json" } }
  );

  return response.data.candidates[0].content.parts[0].text.trim();
}

// ================= APPEL IA : MISTRAL (mistral-small) =================
async function callMistral(phone, userMessage) {
  const history  = getHistory(phone);
  const messages = [...history, { role: "user", content: userMessage }];

  const response = await axios.post(
    "https://api.mistral.ai/v1/chat/completions",
    {
      model: "mistral-small-latest",
      messages: [{ role: "system", content: buildSystemPrompt(phone) }, ...messages],
      max_tokens: 400,
      temperature: 0.6
    },
    { headers: { Authorization: `Bearer ${MISTRAL_API_KEY}`, "Content-Type": "application/json" } }
  );

  return response.data.choices[0].message.content.trim();
}

// ================= ROUTEUR IA : Groq → Gemini → Mistral =================
async function callAI(phone, userMessage) {
  if (GROQ_API_KEY) {
    try { return await callGroq(phone, userMessage); }
    catch (e) { console.error("Groq erreur:", e.message); }
  }
  if (GEMINI_API_KEY) {
    try { return await callGemini(phone, userMessage); }
    catch (e) { console.error("Gemini erreur:", e.message); }
  }
  if (MISTRAL_API_KEY) {
    try { return await callMistral(phone, userMessage); }
    catch (e) { console.error("Mistral erreur:", e.message); }
  }
  return "Bonjour Monsieur/Madame. Pour toute demande administrative, veuillez vous rapprocher du DPAF de votre ministère ou visiter demarchesmtfp.gouv.bj. Merci.";
}

// ================= UTILITAIRES =================
function isValidMatricule(text) {
  return /^MAT[0-9]{3}$/i.test(text ? text.trim() : "");
}

// Détecte un matricule même dans une phrase : "mon matricule est MAT001"
function extractMatricule(text) {
  if (!text) return null;
  const match = text.match(/MAT[0-9]{3}/i);
  return match ? match[0].toUpperCase() : null;
}

// Détection floue acte1 / acte2
function detectActe(msg) {
  if (!msg) return null;
  const cleaned = msg.replace(/[\s\-_\.]/g, "").toLowerCase();
  if (/^act[e3]?[e]?[1il!]$/.test(cleaned)) return "acte1";
  if (/^act[e3]?un$/.test(cleaned))          return "acte1";
  if (/^act[e3]?[2z]$/.test(cleaned))        return "acte2";
  if (/^act[e3]?deux$/.test(cleaned))        return "acte2";
  return null;
}

function formatDate(rawDate) {
  if (!rawDate) return "Non renseignée";
  try {
    const d = new Date(rawDate);
    if (isNaN(d.getTime())) return String(rawDate);
    return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "long", year: "numeric" });
  } catch { return String(rawDate); }
}

// ================= RECHERCHE MATRICULE EN BDD =================
function findMatriculeInDB(matricule) {
  return new Promise((resolve) => {
    dbDossier1.query("SELECT * FROM dossiers WHERE matricule = ?", [matricule], (err1, results1) => {
      if (err1) return resolve({ error: err1.message });
      if (results1.length > 0) return resolve({ status: "trouvé", data: results1[0], source: "base_dossier_1" });
      dbDossier2.query("SELECT * FROM dossiers WHERE matricule = ?", [matricule], (err2, results2) => {
        if (err2) return resolve({ error: err2.message });
        if (results2.length > 0) return resolve({ status: "trouvé", data: results2[0], source: "base_dossier_2" });
        resolve({ status: "non_trouvé" });
      });
    });
  });
}

// ================= WEBHOOK VERIFY =================
app.get("/webhook", (req, res) => {
  const mode      = req.query["hub.mode"];
  const token     = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode === "subscribe" && token === VERIFY_TOKEN) return res.status(200).send(challenge);
  res.sendStatus(403);
});

// ================= WEBHOOK MESSAGE =================
app.post("/webhook", async (req, res) => {
  try {
    const entry    = req.body.entry?.[0];
    const changes  = entry?.changes?.[0];
    const value    = changes?.value;
    const messages = value?.messages;
    if (!messages) return res.sendStatus(200);

    const from       = messages[0].from;
    const msgRaw     = messages[0].text?.body?.trim();
    const msg        = msgRaw?.toLowerCase() || "";
    const phoneNumId = value.metadata.phone_number_id;
    let reply        = "";

    // Sauvegarder message entrant
    db.query("INSERT INTO messages (phone, direction, message) VALUES (?, 'incoming', ?)", [from, msgRaw], () => {});

    // ── PRIORITÉ 1 : Demande de document (acte1 / acte2) ──
    const acteDetecte = detectActe(msg);
    if (acteDetecte) {
      const session = userSessions[from];
      if (!session) {
        reply = "Veuillez d'abord saisir votre matricule pour que je puisse vous envoyer votre document.";
      } else {
        const filename = `${acteDetecte}_${session.matricule}.pdf`;
        const fullUrl  = session.source === "base_dossier_2"
          ? `${BASE_PUBLIC_URL}/projet1/documents2/${filename}`
          : `${BASE_PUBLIC_URL}/projet/documents/${filename}`;
        try {
          await axios.post(
            `https://graph.facebook.com/v25.0/${phoneNumId}/messages`,
            { messaging_product: "whatsapp", to: from, type: "document", document: { link: fullUrl, filename } },
            { headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}` } }
          );
          db.query("INSERT INTO messages (phone, direction, message) VALUES (?, 'outgoing', ?)", [from, `Document envoyé : ${filename}`], () => {});
          return res.sendStatus(200);
        } catch (err) {
          console.error("Erreur envoi document:", err.message);
          reply = "Une erreur s'est produite lors de l'envoi du document. Veuillez réessayer ou contacter le DPAF de votre ministère. Merci.";
        }
      }

      await axios.post(
        `https://graph.facebook.com/v25.0/${phoneNumId}/messages`,
        { messaging_product: "whatsapp", to: from, text: { body: reply } },
        { headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}` } }
      );
      db.query("INSERT INTO messages (phone, direction, message) VALUES (?, 'outgoing', ?)", [from, reply], () => {});
      return res.sendStatus(200);
    }

    // ── PRIORITÉ 2 : Matricule détecté (seul ou dans une phrase) ──
    const matriculeDetecte = extractMatricule(msgRaw);
    if (matriculeDetecte) {
      const result = await findMatriculeInDB(matriculeDetecte);

      if (result.error) {
        addToHistory(from, "user", msgRaw);
        reply = await callAI(from,
          `L'agent a donné le matricule ${matriculeDetecte} mais une erreur base de données s'est produite. Informe-le poliment et dis-lui de réessayer.`
        );
        addToHistory(from, "assistant", reply);

      } else if (result.status === "trouvé") {
        // Sauvegarder toutes les colonnes du dossier en session
        userSessions[from] = { matricule: matriculeDetecte, source: result.source, ...result.data };
        const data = result.data;

        const dossierResume = [
          `Matricule : ${data.matricule}`,
          `Nom : ${data.nom || "Non renseigné"}`,
          `Prénom : ${data.prenom || "Non renseigné"}`,
          `Date de création : ${formatDate(data.date_creation)}`,
          data.statut           ? `Statut : ${data.statut}`                                       : "",
          data.ministere        ? `Ministère : ${data.ministere}`                                 : "",
          data.grade            ? `Grade : ${data.grade}`                                         : "",
          data.poste            ? `Poste : ${data.poste}`                                         : "",
          data.categorie        ? `Catégorie : ${data.categorie}`                                 : "",
          data.echelon          ? `Échelon : ${data.echelon}`                                     : "",
          data.date_recrutement ? `Date de recrutement : ${formatDate(data.date_recrutement)}`    : ""
        ].filter(Boolean).join("\n");

        addToHistory(from, "user", msgRaw);
        // L'IA présente les données de façon naturelle et intelligente
        reply = await callAI(from,
          `Voici les informations trouvées en base de données pour cet agent.\n` +
          `Présente-les de façon claire, chaleureuse et professionnelle.\n` +
          `Dis-lui qu'il peut taper "acte1" ou "acte2" pour recevoir ses documents.\n\n` +
          `DONNÉES DU DOSSIER :\n${dossierResume}`
        );
        addToHistory(from, "assistant", reply);

      } else {
        addToHistory(from, "user", msgRaw);
        reply = await callAI(from,
          `L'agent a donné le matricule ${matriculeDetecte} mais il n'existe pas dans nos bases de données. ` +
          `Informe-le poliment et oriente-le vers le DPAF de son ministère pour vérification.`
        );
        addToHistory(from, "assistant", reply);
      }

    } else {
      // ── PRIORITÉ 3 : TOUT LE RESTE → L'IA gère intelligemment ──
      // Salutations, questions libres, "ok", "merci", questions sur procédures...
      // L'IA a le contexte complet : historique + dossier de l'agent si identifié
      addToHistory(from, "user", msgRaw);
      reply = await callAI(from, msgRaw);
      addToHistory(from, "assistant", reply);
    }

    // ── Envoyer la réponse WhatsApp ──
    try {
      await axios.post(
        `https://graph.facebook.com/v25.0/${phoneNumId}/messages`,
        { messaging_product: "whatsapp", to: from, text: { body: reply } },
        { headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}` } }
      );
      db.query("INSERT INTO messages (phone, direction, message) VALUES (?, 'outgoing', ?)", [from, reply], () => {});
    } catch (err) {
      console.error("Erreur envoi WhatsApp:", err.message);
    }

    res.sendStatus(200);
  } catch (err) {
    console.error("Erreur webhook:", err.message);
    res.sendStatus(500);
  }
});

// ================= API DASHBOARD =================
app.get("/api/conversations", (req, res) => {
  db.query("SELECT DISTINCT phone FROM messages ORDER BY id DESC", (err, result) =>
    err ? res.status(500).json(err) : res.json(result));
});
app.get("/api/messages/:phone", (req, res) => {
  db.query("SELECT * FROM messages WHERE phone = ? ORDER BY created_at ASC", [req.params.phone], (err, result) =>
    err ? res.status(500).json(err) : res.json(result));
});

// ================= SERVEUR =================
const PORT = process.env.PORT || 8100;
const HOST = process.env.IP || "::";
app.listen(PORT, HOST, () => console.log(`Serveur démarré sur ${HOST}:${PORT}`));
