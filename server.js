const express = require('express');
const cors = require('cors');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const pino = require('pino');

const app = express();

// Enable CORS so Netlify & localtunnel can talk to server.js
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Bypass-Tunnel-Reminder']
}));

app.use(express.json());

// In-Memory Data Storage
let appointments = [];
let otpStore = {}; // { phone: "123456" }

// --- WHATSAPP BOT SETUP (BAILEYS) ---
let sock;

async function connectToWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');

  sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: true
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === 'close') {
      const shouldReconnect = (lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut);
      console.log('WhatsApp connection closed. Reconnecting...', shouldReconnect);
      if (shouldReconnect) {
        connectToWhatsApp();
      }
    } else if (connection === 'open') {
      console.log('✅ WhatsApp Bot Connected Successfully!');
    }
  });
}

connectToWhatsApp();

// Helper to format phone numbers for WhatsApp
function formatJid(phone) {
  let cleaned = phone.replace(/[^0-9]/g, '');
  return `${cleaned}@s.whatsapp.net`;
}

// --- API ENDPOINTS ---

// 1. Send 6-Digit OTP via WhatsApp
app.post('/send-otp', async (req, res) => {
  const { phone, language } = req.body;
  if (!phone) return res.status(400).json({ message: 'Phone number required.' });

  const code = Math.floor(100000 + Math.random() * 900000).toString();
  otpStore[phone] = code;

  const messages = {
    en: `Your verification code for Skin & Health Medical Center is: *${code}*`,
    fr: `Votre code de vérification pour Skin & Health Medical Center est : *${code}*`,
    ar: `رمز التحقق الخاص بك لمركز الجلد والصحة هو: *${code}*`
  };

  const messageText = messages[language] || messages.en;

  try {
    const jid = formatJid(phone);
    await sock.sendMessage(jid, { text: messageText });
    console.log(`OTP sent to ${phone}: ${code}`);
    res.json({ success: true, message: 'OTP sent successfully.' });
  } catch (err) {
    console.error('Failed to send OTP via WhatsApp:', err);
    res.status(500).json({ message: 'Failed to send WhatsApp message. Check phone number format.' });
  }
});

// 2. Verify OTP
app.post('/verify-otp', (req, res) => {
  const { phone, code } = req.body;

  if (otpStore[phone] && otpStore[phone] === code) {
    delete otpStore[phone]; // Clear after single use
    return res.json({ success: true, message: 'Phone number verified!' });
  }

  res.status(400).json({ message: 'Invalid or expired verification code.' });
});

// 3. Get Booked Slots for a Date
app.get('/api/booked-slots', (req, res) => {
  const { date } = req.query;
  const takenSlots = appointments
    .filter(app => app.date === date)
    .map(app => app.time);

  res.json({ takenSlots });
});

// 4. Book Appointment & Send WhatsApp Confirmation
app.post('/book-appointment', async (req, res) => {
  const { fullName, phone, date, time, language } = req.body;

  // Check slot collision
  const exists = appointments.some(app => app.date === date && app.time === time);
  if (exists) {
    return res.status(400).json({ message: 'This time slot was just booked by another user.' });
  }

  const newAppointment = { fullName, phone, date, time, language };
  appointments.push(newAppointment);

  // Send WhatsApp confirmation to patient
  const confirmMessages = {
    en: `✅ *Appointment Confirmed!*\n\nHello ${fullName},\nYour appointment at Skin & Health Medical Center is scheduled for:\n📅 *Date:* ${date}\n⏰ *Time:* ${time}\n\nWe look forward to seeing you!`,
    fr: `✅ *Rendez-vous Confirmé !*\n\nBonjour ${fullName},\nVotre rendez-vous au centre Skin & Health est prévu pour :\n📅 *Date :* ${date}\n⏰ *Heure :* ${time}\n\nAu plaisir de vous accueillir !`,
    ar: `✅ *تم تأكيد الموعد!*\n\nمرحباً ${fullName}،\nتم حجز موعدك في مركز الجلد والصحة:\n📅 *التاريخ:* ${date}\n⏰ *الوقت:* ${time}\n\nننتظر زيارتك!`
  };

  try {
    const jid = formatJid(phone);
    await sock.sendMessage(jid, { text: confirmMessages[language] || confirmMessages.en });
  } catch (err) {
    console.error('Failed to send WhatsApp confirmation:', err);
  }

  res.json({ success: true, message: 'Appointment booked successfully!' });
});

// 5. Admin Dashboard API
app.get('/api/admin/appointments', (req, res) => {
  res.json({ appointments });
});

// START SERVER
const PORT = 3000;
app.listen(PORT, () => {
  console.log(`🚀 Backend server running on http://localhost:${PORT}`);
});