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

db.getConnection((err, conn) => { if(err) console.error("DB whatsapp_bot:",err.message); else conn.release(); });
dbDossier1.getConnection((err, conn) => { if(err) console.error("DB dossier1:",err.message); else conn.release(); });
dbDossier2.getConnection((err, conn) => { if(err) console.error("DB dossier2:",err.message); else conn.release(); });

// ================= VARIABLES ENV =================
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN;
const BASE_PUBLIC_URL = process.env.BASE_PUBLIC_URL;

const userSessions = {}; // Sessions utilisateurs par numéro

// ================= WEBHOOK VERIFY =================
app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode === "subscribe" && token === VERIFY_TOKEN) return res.status(200).send(challenge);
  res.sendStatus(403);
});

// ================= VALIDATION MATRICULE =================
function isValidMatricule(text) { return /^MAT[0-9]{3}$/i.test(text); }

// ================= FONCTION POUR CHERCHER MATRICULE =================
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

// ================= WEBHOOK MESSAGE =================
app.post("/webhook", async (req, res) => {
  try {
    const entry = req.body.entry?.[0];
    const changes = entry?.changes?.[0];
    const value = changes?.value;
    const messages = value?.messages;
    if (!messages) return res.sendStatus(200);

    const from = messages[0].from;
    const msgRaw = messages[0].text?.body?.trim();
    const msg = msgRaw?.toLowerCase();
    let reply = "";

    db.query("INSERT INTO messages (phone, direction, message) VALUES (?, 'incoming', ?)", [from, msgRaw], () => {});

    if (msg?.includes("bonjour") || msg?.includes("salut") || msg?.includes("cc") || msg?.includes("bonsoir")) {
      reply = "Bonjour.\nVeuillez saisir votre matricule (ex: MAT001).";
    } else if (msg === "acte1" || msg === "acte2") {
      const session = userSessions[from];
      if (!session) reply = "Veuillez d'abord saisir votre matricule.";
      else {
        const filename = `${msg}_${session.matricule}.pdf`;
        const fullUrl = session.source === "base_dossier_2" ? `${BASE_PUBLIC_URL}/projet1/documents2/${filename}` : `${BASE_PUBLIC_URL}/projet/documents/${filename}`;
        try {
          await axios.post(`https://graph.facebook.com/v25.0/${value.metadata.phone_number_id}/messages`, {
            messaging_product: "whatsapp",
            to: from,
            type: "document",
            document: { link: fullUrl, filename }
          }, { headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}` } });
          db.query("INSERT INTO messages (phone, direction, message) VALUES (?, 'outgoing', ?)", [from, `Document envoyé : ${filename}`], () => {});
          return res.sendStatus(200);
        } catch (err) { console.error(err.message); reply = "Erreur lors de l'envoi du document."; }
      }
    } else if (isValidMatricule(msgRaw)) {
      const matricule = msgRaw.toUpperCase();
      const result = await findMatriculeInDB(matricule);

      if (result.error) reply = "Erreur serveur.";
      else if (result.status === "trouvé") {
        userSessions[from] = { matricule, source: result.source, ...result.data };
        const data = result.data;
        reply = `Informations trouvées :\n\nMatricule : ${data.matricule}\nNom : ${data.nom}\nPrénom : ${data.prenom}\nDate création : ${data.date_creation || "Non renseignée"}\n\nTapez 👉 acte1\nTapez 👉 acte2`;
      } else reply = "Aucun dossier trouvé.";
    } else reply = "Message non reconnu.";

    try {
      await axios.post(`https://graph.facebook.com/v25.0/${value.metadata.phone_number_id}/messages`, {
        messaging_product: "whatsapp",
        to: from,
        text: { body: reply }
      }, { headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}` } });
      db.query("INSERT INTO messages (phone, direction, message) VALUES (?, 'outgoing', ?)", [from, reply], () => {});
    } catch (err) { console.error(err.message); }

    res.sendStatus(200);
  } catch (err) { console.error(err.message); res.sendStatus(500); }
});

// ================= API DASHBOARD =================
app.get("/api/conversations", (req, res) => {
  db.query("SELECT DISTINCT phone FROM messages ORDER BY id DESC", (err, result) => err ? res.status(500).json(err) : res.json(result));
});
app.get("/api/messages/:phone", (req, res) => {
  db.query("SELECT * FROM messages WHERE phone = ? ORDER BY created_at ASC", [req.params.phone], (err, result) => err ? res.status(500).json(err) : res.json(result));
});

// ================= SERVEUR =================
const PORT = process.env.PORT || 8100;
const HOST = process.env.IP || "::";
app.listen(PORT, HOST, () => console.log(`Serveur démarré sur ${HOST}:${PORT}`));