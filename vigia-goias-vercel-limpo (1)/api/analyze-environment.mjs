const model = process.env.GEMINI_MODEL || 'gemini-flash-latest';
const apiKey = process.env.GEMINI_API_KEY;
const maxImageBytes = 6 * 1024 * 1024;

const schema = {
  type: 'object',
  properties: {
    leitura_terreno: { type: 'string' },
    risco_geral: { type: 'string', enum: ['Alto', 'Médio', 'Baixo'] },
    riscos_epidemiologicos: { type: 'array', items: { type: 'object', properties: {
      titulo: { type: 'string' }, nivel: { type: 'string', enum: ['Alto', 'Médio', 'Baixo'] }, descricao: { type: 'string' }, proximo_passo: { type: 'string' }, confianca: { type: 'number', minimum: 0, maximum: 100 },
    }, required: ['titulo', 'nivel', 'descricao', 'proximo_passo', 'confianca'] } },
    riscos_ambientais: { type: 'array', items: { type: 'object', properties: {
      titulo: { type: 'string' }, nivel: { type: 'string', enum: ['Alto', 'Médio', 'Baixo'] }, descricao: { type: 'string' }, proximo_passo: { type: 'string' }, confianca: { type: 'number', minimum: 0, maximum: 100 },
    }, required: ['titulo', 'nivel', 'descricao', 'proximo_passo', 'confianca'] } },
    limitacoes: { type: 'string' },
    marcacoes: { type: 'array', minItems: 1, items: { type: 'object', properties: {
      x: { type: 'number', minimum: 0, maximum: 1 }, y: { type: 'number', minimum: 0, maximum: 1 }, raio: { type: 'number', minimum: 0.02, maximum: 0.35 }, categoria: { type: 'string' }, motivo: { type: 'string' }, nivel: { type: 'string', enum: ['Alto', 'Médio', 'Baixo'] },
    }, required: ['x', 'y', 'raio', 'categoria', 'motivo', 'nivel'] } },
  },
  required: ['leitura_terreno', 'risco_geral', 'riscos_epidemiologicos', 'riscos_ambientais', 'limitacoes', 'marcacoes'],
};

function json(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' }, body: JSON.stringify(body) };
}

function extractJson(text) {
  const cleaned = String(text || '').replace(/```json|```/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('O Gemini não retornou JSON estruturado.');
  return JSON.parse(cleaned.slice(start, end + 1));
}

function validate(result) {
  if (!result || typeof result.leitura_terreno !== 'string' || !result.risco_geral || !result.limitacoes) throw new Error('O Gemini retornou um relatório incompleto.');
  if (!Array.isArray(result.riscos_epidemiologicos) || !Array.isArray(result.riscos_ambientais)) throw new Error('O Gemini não retornou os blocos de riscos esperados.');
  if (!Array.isArray(result.marcacoes) || result.marcacoes.length === 0) throw new Error('O Gemini não retornou marcações visuais para desenhar na imagem.');
  for (const marker of result.marcacoes) {
    if (!['x', 'y', 'raio'].every(key => Number.isFinite(Number(marker[key])) && Number(marker[key]) >= 0 && Number(marker[key]) <= 1)) throw new Error('O Gemini retornou coordenadas inválidas.');
  }
  return result;
}

async function analyze(payload) {
  if (!apiKey) throw new Error('GEMINI_API_KEY não está configurada no Vercel.');
  const image = String(payload?.imageBase64 || '');
  const mediaType = String(payload?.mediaType || 'image/jpeg');
  const localidade = String(payload?.localidade || 'Localidade não informada').trim().slice(0, 240);
  if (!image || image.length * 0.75 > maxImageBytes) throw new Error('Envie uma imagem válida de até 6 MB.');
  const prompt = `Você é um analista de vigilância ambiental e epidemiológica no Brasil. Analise a imagem como triagem visual preventiva do protótipo VigIA Goiás, desenvolvido e testado no Estado de Goiás. Localidade informada pelo usuário: ${localidade}.\n\nMantenha um relatório detalhado e descritivo, no estilo de um relatório preliminar: leitura do terreno em parágrafo completo; risco geral; riscos epidemiológicos; riscos ambientais; e limitações. Para cada risco, informe título específico, nível Alto/Médio/Baixo, descrição baseada somente em evidências visíveis e contexto da localidade, próximo passo operacional e confiança de 0 a 100.\n\nConsidere explicitamente condições de saneamento básico — abastecimento de água, esgotamento sanitário, manejo de resíduos sólidos e drenagem/manejo de águas pluviais — apenas quando houver evidência visual ou quando o contexto informado justificar uma recomendação de consulta a dados oficiais. Quando houver água doce, esgoto, alagamento, caramujos ou condições compatíveis, inclua risco contextual de esquistossomose de forma cautelosa: a doença está relacionada ao saneamento precário e ao contato com água doce contaminada, mas uma fotografia não confirma caramujo infectado, parasita ou doença. Relacione também riscos possíveis de arboviroses, leptospirose, leishmaniose e animais peçonhentos somente quando houver evidência ou contexto plausível. Não diagnostique doenças e não afirme que vetores, roedores, água parada, caramujos, patógenos ou contaminação estão confirmados quando não forem visíveis.\n\nExplique que a base epidemiológica pode trabalhar com taxas por 100 mil habitantes e tendência temporal quando houver dados de casos e população; não invente números. Para marcacoes, desenhe círculos sobre regiões realmente observáveis na imagem: use x e y como centro normalizado de 0 a 1, raio normalizado, categoria, motivo e nível. Sempre retorne pelo menos uma marcação para um elemento visível, como entulho, lixo, vegetação, pneu, água, esgoto ou drenagem. Responda exclusivamente no JSON do schema.`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  let response;
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }, { inline_data: { mime_type: mediaType, data: image } }] }], generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.15 } }),
      signal: controller.signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('O Gemini demorou mais de 45 segundos para responder. Tente uma imagem menor ou faça uma nova tentativa.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
  const upstreamText = await response.text();
  let raw = {};
  try { raw = upstreamText.trim() ? JSON.parse(upstreamText) : {}; } catch { throw new Error(`O Gemini retornou uma resposta inválida (HTTP ${response.status}).`); }
  if (!response.ok) throw new Error(raw?.error?.message || `Gemini HTTP ${response.status}`);
  if (!Object.keys(raw).length) throw new Error('O Gemini retornou uma resposta vazia.');
  const text = raw?.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('') || '';
  return validate(extractJson(text));
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Método não permitido.' });
  try {
    const payload = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const result = await analyze(payload);
    return res.status(200).json({ ok: true, analysis: result });
  } catch (error) {
    return res.status(400).json({ ok: false, error: error?.message || 'Falha ao analisar a imagem.' });
  }
}
