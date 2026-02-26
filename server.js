const express = require("express");
const axios = require("axios");
const path = require("path");
const mysql = require("mysql2");

const app = express();
app.use(express.json());

/* ===============================
   VARIABLES D'ENVIRONNEMENT
================================= */

const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN;
const BASE_PUBLIC_URL = process.env.BASE_PUBLIC_URL;

/* ===============================
   DOSSIERS STATIQUES
================================= */

app.use("/projet", express.static(path.join(__dirname, "projet")));
app.use(express.static(__dirname));

/* ===============================
   CONNEXIONS MYSQL (3 BASES)
================================= */

const dbBase1 = mysql.createPool({
  host: process.env.DB1_HOST,
  user: process.env.DB1_USER,
  password: process.env.DB1_PASSWORD,
  database: process.env.DB1_NAME
});

const dbBase2 = mysql.createPool({
  host: process.env.DB2_HOST,
  user: process.env.DB2_USER,
  password: process.env.DB2_PASSWORD,
  database: process.env.DB2_NAME
});

const dbMessages = mysql.createPool({
  host: process.env.DBM_HOST,
  user: process.env.DBM_USER,
  password: process.env.DBM_PASSWORD,
  database: process.env.DBM_NAME
});

const userSessions = {};

/* ===============================
   WEBHOOK VERIFY
================================= */

app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode && token === VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  res.sendStatus(403);
});

/* ===============================
   VALIDATION MATRICULE
================================= */

function isValidMatricule(text) {
  return /^MAT[0-9]{3}$/i.test(text);
}

/* ===============================
   WEBHOOK
================================= */

app.post("/webhook", async (req, res) => {

  const entry = req.body.entry?.[0];
  const changes = entry?.changes?.[0];
  const value = changes?.value;
  const messages = value?.messages;

  if (!messages) return res.sendStatus(200);

  const from = messages[0].from;
  const msgRaw = messages[0].text?.body?.trim();
  const msg = msgRaw?.toLowerCase();
  let reply = "";

  // ENREGISTRER MESSAGE ENTRANT
  dbMessages.query(
    "INSERT INTO messages (phone, direction, message) VALUES (?, 'incoming', ?)",
    [from, msgRaw]
  );

  /* ===============================
     SALUTATION
  ================================= */

  if (
    msg?.includes("bonjour") ||
    msg?.includes("salut") ||
    msg?.includes("bonsoir")
  ) {
    reply = "Bonjour.\nVeuillez saisir votre matricule (ex: MAT001).";
  }

  /* ===============================
     ACTES PDF
  ================================= */

  else if (msg === "acte1" || msg === "acte2") {

    const session = userSessions[from];

    if (!session) {
      reply = "Veuillez d'abord saisir votre matricule.";
    } else {

      const filename = `${msg}_${session.matricule}.pdf`;
      const fullUrl = `${BASE_PUBLIC_URL}/projet/documents/${filename}`;

      try {
        await axios.post(
          `https://graph.facebook.com/v25.0/${value.metadata.phone_number_id}/messages`,
          {
            messaging_product: "whatsapp",
            to: from,
            type: "document",
            document: {
              link: fullUrl,
              filename: filename
            }
          },
          {
            headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}` }
          }
        );

        dbMessages.query(
          "INSERT INTO messages (phone, direction, message) VALUES (?, 'outgoing', ?)",
          [from, `Document envoyé : ${filename}`]
        );

        return res.sendStatus(200);

      } catch (err) {
        reply = "Erreur lors de l'envoi du document.";
      }
    }
  }

  /* ===============================
     RECHERCHE BASE 1 PUIS BASE 2
  ================================= */

  else if (isValidMatricule(msgRaw)) {

    dbBase1.query(
      "SELECT * FROM dossiers WHERE matricule = ?",
      [msgRaw],
      (err, results1) => {

        if (results1 && results1.length > 0) {

          userSessions[from] = results1[0];

          reply =
            `Informations trouvées :\n\n` +
            `Matricule : ${results1[0].matricule}\n` +
            `Nom : ${results1[0].nom}\n` +
            `Prénom : ${results1[0].prenom}\n\n` +
            `Tapez 👉 acte1\nTapez 👉 acte2`;

          sendReply();

        } else {

          dbBase2.query(
            "SELECT * FROM dossiers WHERE matricule = ?",
            [msgRaw],
            (err, results2) => {

              if (results2 && results2.length > 0) {

                userSessions[from] = results2[0];

                reply =
                  `Informations trouvées :\n\n` +
                  `Matricule : ${results2[0].matricule}\n` +
                  `Nom : ${results2[0].nom}\n` +
                  `Prénom : ${results2[0].prenom}\n\n` +
                  `Tapez 👉 acte1\nTapez 👉 acte2`;

              } else {
                reply = "Aucun dossier trouvé.";
              }

              sendReply();
            }
          );
        }
      }
    );

    return res.sendStatus(200);
  }

  else {
    reply = "Message non reconnu.";
  }

  async function sendReply() {
    await axios.post(
      `https://graph.facebook.com/v25.0/${value.metadata.phone_number_id}/messages`,
      {
        messaging_product: "whatsapp",
        to: from,
        text: { body: reply },
      },
      {
        headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}` }
      }
    );

    dbMessages.query(
      "INSERT INTO messages (phone, direction, message) VALUES (?, 'outgoing', ?)",
      [from, reply]
    );
  }

  await sendReply();
  res.sendStatus(200);
});

/* ===============================
   DASHBOARD API
================================= */

app.get("/api/conversations", (req, res) => {
  dbMessages.query(
    "SELECT DISTINCT phone FROM messages ORDER BY id DESC",
    (err, result) => {
      if (err) return res.status(500).json(err);
      res.json(result);
    }
  );
});

app.get("/api/messages/:phone", (req, res) => {
  dbMessages.query(
    "SELECT * FROM messages WHERE phone = ? ORDER BY created_at ASC",
    [req.params.phone],
    (err, result) => {
      if (err) return res.status(500).json(err);
      res.json(result);
    }
  );
});

/* ===============================
   SERVER START
================================= */

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log("Serveur lancé sur port " + PORT);
});