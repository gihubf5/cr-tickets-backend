const router = require('express').Router();
const auth = require('../middleware/auth');

const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const MAX_TEXT_LENGTH = 4000;

const SYSTEM_INSTRUCTION = `You help write ticket descriptions for a software change-request/bug tracking system.
Fix grammar and spelling, and rewrite the text into a clear, professional ticket description.
Preserve every specific detail exactly as given (client/module names, ticket numbers, dates, steps) - never invent, drop, or alter facts.
Output plain text only - no markdown, no preamble, no quotes around the result.`;

// POST /api/ai/improve-text - any authenticated user; transforms text only, never touches the DB.
router.post('/improve-text', auth, async (req, res) => {
  const text = (req.body.text || '').trim();
  if (!text) {
    return res.status(400).json({ success: false, error: 'Text is required.' });
  }
  if (text.length > MAX_TEXT_LENGTH) {
    return res.status(400).json({ success: false, error: `Text is too long (max ${MAX_TEXT_LENGTH} characters).` });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ success: false, error: 'AI feature is not configured. Ask an admin to set GEMINI_API_KEY.' });
  }

  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
        contents: [{ parts: [{ text }] }],
      }),
    });

    const data = await response.json();
    const improved = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();

    if (!response.ok || !improved) {
      console.error('Gemini improve-text failed:', JSON.stringify(data));
      return res.status(502).json({ success: false, error: 'AI request failed, please try again.' });
    }

    res.json({ success: true, improved });
  } catch (err) {
    console.error('Gemini improve-text error:', err);
    res.status(502).json({ success: false, error: 'AI request failed, please try again.' });
  }
});

module.exports = router;
