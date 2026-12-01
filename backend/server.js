
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const cron = require("node-cron");
const { Pool } = require("pg");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const TIME_ZONE = process.env.TIME_ZONE || "America/Sao_Paulo";
const API_VERSION = process.env.WHATSAPP_API_VERSION || "v27.0";

app.use(cors({
  origin: [
    "https://kaikwillian5-bit.github.io"
  ],
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "x-test-key"]
}));

app.options(/.*/, cors());

app.use(express.json({ limit: "100kb" }));

if (!process.env.DATABASE_URL) {
  console.error("ERRO: configure DATABASE_URL no arquivo .env.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === "true"
    ? { rejectUnauthorized: false }
    : undefined
});

async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS appointments (
      id TEXT PRIMARY KEY,
      client TEXT NOT NULL,
      phone TEXT NOT NULL,
      service_id TEXT,
      service TEXT NOT NULL DEFAULT '',
      appointment_date DATE NOT NULL,
      appointment_time TIME NOT NULL,
      appointment_at TIMESTAMPTZ NOT NULL,
      reminder_sent_at TIMESTAMPTZ,
      reminder_message_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_appointments_reminder
      ON appointments (appointment_at, reminder_sent_at);
  `);

  console.log("Banco de dados preparado.");
}

function cleanPhone(value) {
  return String(value || "").replace(/\D/g, "");
}

function parseAppointment(body) {
  const id = String(body.id || "").trim();
  const client = String(body.client || "").trim();
  const phone = cleanPhone(body.phone);
  const service = String(body.service || "").trim();
  const serviceId = body.serviceId == null
    ? null
    : String(body.serviceId);

  const date = String(body.date || "").trim();
  const time = String(body.time || "").trim();

  if (!id || !client || !phone || !date || !time) {
    throw new Error(
      "Campos obrigatórios: id, client, phone, date e time."
    );
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("A data deve estar no formato YYYY-MM-DD.");
  }

  if (!/^\d{2}:\d{2}$/.test(time)) {
    throw new Error("O horário deve estar no formato HH:MM.");
  }

  if (phone.length < 10 || phone.length > 15) {
    throw new Error(
      "Telefone inválido. Informe DDI + DDD + número."
    );
  }

  const appointmentAt = new Date(`${date}T${time}:00-03:00`);

  if (Number.isNaN(appointmentAt.getTime())) {
    throw new Error(
      "Não foi possível interpretar data e horário."
    );
  }

  return {
    id,
    client,
    phone,
    serviceId,
    service,
    date,
    time,
    appointmentAt
  };
}

// ROTA PRINCIPAL
app.get("/", (_req, res) => {
  res.json({
    name: "Maria Vitória Beauty - Backend de lembretes",
    status: "online",
    timeZone: TIME_ZONE
  });
});

// VERIFICAÇÃO DO BACKEND E BANCO
app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      status: "ok",
      database: "connected"
    });
  } catch (error) {
    console.error("Health check:", error.message);

    res.status(500).json({
      status: "error",
      database: "unavailable"
    });
  }
});

// CADASTRAR OU ATUALIZAR AGENDAMENTO
app.post("/api/appointments", async (req, res) => {
  try {
    const appointment = parseAppointment(req.body);

    await pool.query(
      `INSERT INTO appointments
        (
          id,
          client,
          phone,
          service_id,
          service,
          appointment_date,
          appointment_time,
          appointment_at,
          reminder_sent_at,
          reminder_message_id,
          updated_at
        )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULL,NULL,NOW())

       ON CONFLICT (id) DO UPDATE SET
         client = EXCLUDED.client,
         phone = EXCLUDED.phone,
         service_id = EXCLUDED.service_id,
         service = EXCLUDED.service,
         appointment_date = EXCLUDED.appointment_date,
         appointment_time = EXCLUDED.appointment_time,
         appointment_at = EXCLUDED.appointment_at,
         reminder_sent_at = NULL,
         reminder_message_id = NULL,
         updated_at = NOW()`,
      [
        appointment.id,
        appointment.client,
        appointment.phone,
        appointment.serviceId,
        appointment.service,
        appointment.date,
        appointment.time,
        appointment.appointmentAt
      ]
    );

    res.status(201).json({
      success: true,
      appointmentId: appointment.id
    });

  } catch (error) {
    console.error("Erro ao salvar agendamento:", error.message);

    res.status(400).json({
      success: false,
      error: error.message
    });
  }
});

// EXCLUIR AGENDAMENTO
app.delete("/api/appointments/:id", async (req, res) => {
  try {
    const result = await pool.query(
      "DELETE FROM appointments WHERE id = $1",
      [String(req.params.id)]
    );

    res.json({
      success: true,
      deleted: result.rowCount > 0
    });

  } catch (error) {
    console.error("Erro ao excluir agendamento:", error.message);

    res.status(500).json({
      success: false,
      error: "Não foi possível excluir."
    });
  }
});

// CONFIGURAÇÃO DA MENSAGEM EXIBIDA NO FRONTEND
app.get("/api/settings/reminder-template", (_req, res) => {
  res.json({
    templateConfirmacao:
      "🌸Oii {{1}} tudo bem? Passando para lembrar nosso horário para {{2}} às {{3}}. Posso confirmar?",

    templateLang:
      process.env.WHATSAPP_TEMPLATE_LANGUAGE || "pt_BR"
  });
});

// ENVIO DO MODELO OFICIAL DA META
async function sendWhatsAppTemplate(appointment) {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const templateName = process.env.WHATSAPP_TEMPLATE_NAME;
  const language =
    process.env.WHATSAPP_TEMPLATE_LANGUAGE || "pt_BR";

  if (!token || !phoneNumberId || !templateName) {
    throw new Error(
      "Configure WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID e WHATSAPP_TEMPLATE_NAME."
    );
  }

  const appointmentTime = String(
    appointment.appointment_time || appointment.time || ""
  ).slice(0, 5);

  if (!appointmentTime) {
    throw new Error("Horário do agendamento não informado.");
  }

  const url =
    `https://graph.facebook.com/${API_VERSION}/${phoneNumberId}/messages`;

  const response = await fetch(url, {
    method: "POST",

    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },

    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: appointment.phone,
      type: "template",

      template: {
        name: templateName,

        language: {
          code: language
        },

        components: [
          {
            type: "body",

            parameters: [
              {
                type: "text",
                text: appointment.client
              },
              {
                type: "text",
                text: appointment.service || "seu atendimento"
              },
              {
                type: "text",
                text: appointmentTime
              }
            ]
          }
        ]
      }
    })
  });

const data = await response.json().catch(() => ({}));

if (!response.ok) {
  console.error(
    "Resposta completa da Meta:",
    JSON.stringify(data, null, 2)
  );

  const metaError = data.error || {};

  throw new Error(
    `Meta API HTTP ${response.status} | ` +
    `Código: ${metaError.code || "N/D"} | ` +
    `Subcódigo: ${metaError.error_subcode || "N/D"} | ` +
    `Mensagem: ${metaError.message || "Erro desconhecido"}`
  );
}
  

  return data.messages?.[0]?.id || null;
}

// TESTE MANUAL PROTEGIDO DO WHATSAPP
app.post("/api/whatsapp/test", async (req, res) => {
  try {
    const testKey = process.env.WHATSAPP_TEST_KEY;
    const suppliedKey = req.get("x-test-key");

    if (!testKey) {
      return res.status(503).json({
        success: false,
        error: "WHATSAPP_TEST_KEY não configurada."
      });
    }

    if (!suppliedKey || suppliedKey !== testKey) {
      return res.status(401).json({
        success: false,
        error: "Chave de teste inválida."
      });
    }

    const phone = cleanPhone(req.body.phone);
    const client = String(req.body.client || "").trim();
    const service = String(req.body.service || "").trim();
    const time = String(req.body.time || "").trim();

    if (!client || !phone || !time) {
      return res.status(400).json({
        success: false,
        error: "Informe client, phone e time."
      });
    }

    if (phone.length < 10 || phone.length > 15) {
      return res.status(400).json({
        success: false,
        error: "Telefone inválido."
      });
    }

    if (!/^\d{2}:\d{2}$/.test(time)) {
      return res.status(400).json({
        success: false,
        error: "Horário inválido. Use HH:MM."
      });
    }

    const messageId = await sendWhatsAppTemplate({
      phone,
      client,
      service,
      time
    });

    res.json({
      success: true,
      message: "Mensagem aceita pela API do WhatsApp.",
      messageId
    });

  } catch (error) {
    console.error("Erro no teste do WhatsApp:", error.message);

    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// CONTROLE DO PROCESSAMENTO DOS LEMBRETES
let reminderJobRunning = false;

async function processReminders() {
  if (reminderJobRunning) {
    console.log("[LEMBRETES] Já existe uma execução em andamento.");
    return;
  }

  reminderJobRunning = true;

  try {
    console.log("[LEMBRETES] Iniciando verificação...");

    // Verifica o horário atual do banco de dados.
    const clock = await pool.query(`
      SELECT NOW() AS horario_banco,
             NOW() AT TIME ZONE $1 AS horario_local
    `, [TIME_ZONE]);

    console.log("[LEMBRETES] Relógio:", clock.rows[0]);

    // Busca agendamentos que precisam receber lembrete.
    const result = await pool.query(`
      SELECT id, client, phone, service,
             appointment_date, appointment_time, appointment_at
      FROM appointments
      WHERE reminder_sent_at IS NULL
        AND appointment_at > NOW()
        AND appointment_at <= NOW() + INTERVAL '24 hours'
      ORDER BY appointment_at ASC
      LIMIT 50
    `);

    console.log(
      `[LEMBRETES] Agendamentos encontrados: ${result.rows.length}`
    );

    // Se não encontrar, mostra os próximos agendamentos pendentes.
    if (result.rows.length === 0) {
      const pending = await pool.query(`
        SELECT id, client, appointment_at,
               appointment_at - NOW() AS tempo_restante
        FROM appointments
        WHERE reminder_sent_at IS NULL
          AND appointment_at > NOW()
        ORDER BY appointment_at ASC
        LIMIT 5
      `);

      console.log(
        "[LEMBRETES] Próximos agendamentos pendentes:",
        pending.rows
      );

      return;
    }

    // Processa os lembretes encontrados.
    for (const appointment of result.rows) {
      try {
        console.log(
          `[LEMBRETES] Enviando para ${appointment.client} (${appointment.phone})`
        );

        const messageId = await sendWhatsAppTemplate(appointment);

        if (!messageId) {
          throw new Error("A API não retornou o ID da mensagem.");
        }

        await pool.query(`
          UPDATE appointments
          SET reminder_sent_at = NOW(),
              reminder_message_id = $1
          WHERE id = $2
        `, [messageId, appointment.id]);

        console.log(
          `[LEMBRETES] Enviado com sucesso. ID: ${messageId}`
        );

      } catch (error) {
        console.error(
          `[LEMBRETES] Erro no agendamento ${appointment.id}:`,
          error.message
        );
      }
    }

  } catch (error) {
    console.error("[LEMBRETES] Erro na verificação:", error);

  } finally {
    reminderJobRunning = false;
    console.log("[LEMBRETES] Verificação finalizada.");
  }
}

// VERIFICA OS AGENDAMENTOS A CADA MINUTO
cron.schedule(
  "* * * * *",
  processReminders,
  { timezone: TIME_ZONE }
);

// TRATAMENTO DE ERROS
app.use((error, _req, res, _next) => {
  console.error("Erro inesperado:", error);

  res.status(500).json({
    success: false,
    error: "Erro interno do servidor."
  });
});

// INICIALIZAÇÃO DO BACKEND
initializeDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(
        `Backend Maria Vitória Beauty rodando na porta ${PORT}.`
      );

      console.log(`Fuso horário: ${TIME_ZONE}.`);

      console.log(
        "Verificação de lembretes: a cada minuto."
      );

      processReminders();
    });
  })
  .catch(error => {
    console.error(
      "Não foi possível iniciar o backend:",
      error
    );

    process.exit(1);
  });
