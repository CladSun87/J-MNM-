import express from "express";
import fetch from "node-fetch";
import cors from "cors";
import dotenv from "dotenv";
import path from "path";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// Servir archivos estáticos (HTML/CSS/JS) desde la raíz del proyecto
app.use(express.static(path.join(process.cwd())));

// Lee las API keys desde variables de entorno
const OPENAI_KEY = process.env.OPENAI_API_KEY;
const REBRICKABLE_KEY = process.env.REBRICKABLE_KEY;
if (!REBRICKABLE_KEY) {
  console.warn('[Warning] REBRICKABLE_KEY no está configurada. Añade REBRICKABLE_KEY en tu .env para habilitar la proxy a Rebrickable.');
}
if (!OPENAI_KEY) {
  console.warn("[Warning] OPENAI_API_KEY no está configurada. Exporta la variable OPENAI_API_KEY en tu entorno o crea un archivo .env.");
}

// Endpoint proxy para consultar sets de Rebrickable de forma segura
app.get('/api/sets', async (req, res) => {
  try {
    if (!REBRICKABLE_KEY) return res.status(500).json({ error: 'REBRICKABLE_KEY no configurada en el servidor.' });

    const count = parseInt(req.query.count || '6', 10);

    const headers = { 'Authorization': `key ${REBRICKABLE_KEY}` };

    // Helper para llamar a la API de Rebrickable
    const fetchSets = async (path) => {
      const r = await fetch(`https://rebrickable.com/api/v3/lego${path}`, { headers });
      if (!r.ok) {
        const text = await r.text();
        throw new Error(`Rebrickable error ${r.status}: ${text}`);
      }
      return r.json();
    };

    // Obtener sets nuevos (por año) y "populares" (aprox. por número de piezas)
    const newestPromise = fetchSets(`/sets/?page_size=${count}&ordering=-year_released&page=1`);
    const popularPromise = fetchSets(`/sets/?page_size=${count}&ordering=-num_parts&page=1`);

    const [newestData, popularData] = await Promise.all([newestPromise, popularPromise]);

    const mapSets = (arr) => (arr || []).map(s => ({
      set_num: s.set_num,
      name: s.name,
      img: s.set_img_url,
      parts: s.num_parts || 0,
      theme: s.theme_name || ''
    }));

    let combined = [...mapSets(newestData.results || []), ...mapSets(popularData.results || [])];

    // Eliminar duplicados por set_num
    const seen = new Set();
    combined = combined.filter(s => { if (seen.has(s.set_num)) return false; seen.add(s.set_num); return true; });

    // Mezclar y cortar al tamaño solicitado
    for (let i = combined.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [combined[i], combined[j]] = [combined[j], combined[i]];
    }

    combined = combined.slice(0, Math.max(count, combined.length));

    res.json({ sets: combined });
  } catch (err) {
    console.error('Error en /api/sets:', err);
    res.status(500).json({ error: 'Error al obtener sets desde Rebrickable.' });
  }
});

app.post("/brickbot", async (req, res) => {
  try {
    const { message } = req.body || {};

    // Prompt del sistema: definimos personalidad y idioma
    const systemPrompt = `Eres BrickBot, un asistente experto en LEGO. Respondes en español, siempre amable y con un toque gracioso cuando sea apropiado. Si no sabes algo, dilo honestamente y ofrece una sugerencia útil. Mantén las respuestas breves y claras cuando el usuario lo pida.`;

    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${OPENAI_KEY}`
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: message }
        ],
        max_tokens: 500,
        temperature: 0.8
      })
    });

    const data = await response.json();

    if (!data.choices || !data.choices[0] || !data.choices[0].message) {
      console.error("Respuesta inesperada de OpenAI:", data);
      return res.status(500).json({ reply: "Error al conectar con OpenAI." });
    }

    res.json({ reply: data.choices[0].message.content });
  } catch (err) {
    console.error("Error del servidor:", err);
    res.status(500).json({ reply: "Error interno del servidor." });
  }
});

// Endpoint simple de estado/health
app.get('/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString(), openai: !!OPENAI_KEY });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🧱 BrickBot escuchando en http://localhost:${PORT}`));
