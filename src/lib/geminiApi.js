/* Gemini API proxy — called from client side via a simple fetch wrapper.
   NOTE: For production hardening, proxy this through a Supabase Edge Function
   so the Gemini API key stays strictly server-side. */

function sanitizeTips(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(item => item && typeof item === 'object')
    .slice(0, 5)
    .map(item => ({
      category: String(item.category || 'General').slice(0, 50),
      overspend_amount: Math.max(0, Number(item.overspend_amount) || 0),
      suggestion: String(item.suggestion || '').slice(0, 400),
      estimated_saving: Math.max(0, Number(item.estimated_saving) || 0),
    }))
    .filter(item => item.suggestion.length > 0)
}

export async function getAISuggestions(transactionSummary) {
  if (!transactionSummary || Object.keys(transactionSummary).length === 0) {
    return []
  }

  const apiKey = import.meta.env.VITE_GEMINI_API_KEY
  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    return getMockSuggestions()
  }

  const prompt = `Analyse this user's spending data for the last 30 days and provide insights.

Transaction Summary:
${JSON.stringify(transactionSummary, null, 2)}

Identify the top 3 unnecessary spend patterns. For each, give a specific, friendly, actionable suggestion to reduce it. 

Respond ONLY with valid JSON in this exact format:
[
  {
    "category": "Category Name",
    "overspend_amount": 1500,
    "suggestion": "Specific actionable tip here",
    "estimated_saving": 500
  }
]`

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
          },
        }),
      }
    )

    if (!response.ok) {
      if (response.status === 429) {
        throw new Error('QUOTA_EXCEEDED')
      }
      throw new Error(`Gemini API error: ${response.status}`)
    }

    const data = await response.json()
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '[]'
    const parsed = JSON.parse(text)
    const clean = sanitizeTips(parsed)
    return clean.length > 0 ? clean : getMockSuggestions()
  } catch (err) {
    if (err.message === 'QUOTA_EXCEEDED') throw err
    console.error('Gemini API failed, using mock:', err)
    return getMockSuggestions()
  }
}

function getMockSuggestions() {
  return [
    {
      category: 'Food',
      overspend_amount: 2400,
      suggestion: 'You spent ₹2,400 on food delivery this month — 3× your usual. Cooking at home 3 extra days could save ~₹800 next month.',
      estimated_saving: 800,
    },
    {
      category: 'Entertainment',
      overspend_amount: 1200,
      suggestion: 'Entertainment spend jumped 60% this month. Consider cancelling 1-2 streaming subscriptions you rarely use to save ₹400/month.',
      estimated_saving: 400,
    },
    {
      category: 'Shopping',
      overspend_amount: 3500,
      suggestion: 'Impulse shopping detected — 5 purchases under ₹500 each. Try a 24-hour wait rule before buying non-essentials.',
      estimated_saving: 1200,
    },
  ]
}
