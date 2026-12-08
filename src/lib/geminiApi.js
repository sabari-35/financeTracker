/* Gemini API proxy — insights + Receipt/UPI OCR via Gemini Vision.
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
        headers: { 'Content-Type': 'application/json' },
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
      if (response.status === 429) throw new Error('QUOTA_EXCEEDED')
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

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      const base64 = result.split(',')[1]
      if (!base64) reject(new Error('Could not read image data'))
      else resolve(base64)
    }
    reader.onerror = () => reject(new Error('Failed to read image file'))
    reader.readAsDataURL(file)
  })
}

/**
 * Scans a receipt or UPI payment screenshot using Gemini Vision and returns structured fields.
 */
export async function scanReceiptWithGemini(file, availableCategoryNames = []) {
  if (!file) throw new Error('No image provided')
  if (!file.type.startsWith('image/')) throw new Error('Please upload an image file (PNG, JPG, WebP)')
  if (file.size > 6 * 1024 * 1024) throw new Error('Image must be under 6 MB')

  const apiKey = import.meta.env.VITE_GEMINI_API_KEY
  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    throw new Error('Add VITE_GEMINI_API_KEY in .env to enable AI Receipt OCR')
  }

  const base64Data = await fileToBase64(file)
  const catList = availableCategoryNames.length
    ? availableCategoryNames.join(', ')
    : 'Food, Transport, Shopping, Rent, Health, Entertainment, Subscriptions, Other'

  const prompt = `Extract transaction details from this receipt or UPI payment screenshot.
Choose the closest category ONLY from: ${catList}.
Determine entry_kind: "income" if it clearly shows money received / cashback / refund credited to the user, otherwise "expense".
Determine payment_method: "upi" (GPay, PhonePe, Paytm, BHIM, UPI), "card" (Visa, Mastercard, RuPay, Credit/Debit card), or "cash".
Determine type: "necessary" or "unnecessary".
Return ONLY valid JSON:
{
  "amount": 0,
  "category": "Other",
  "entry_kind": "expense",
  "payment_method": "upi",
  "type": "necessary",
  "merchant_name": "",
  "note": "",
  "date": ""
}
Use YYYY-MM-DD for date if visible on receipt, otherwise empty string.`

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: file.type || 'image/jpeg',
                  data: base64Data,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      }),
    }
  )

  if (!response.ok) {
    if (response.status === 429) throw new Error('Gemini API quota exceeded. Try again shortly.')
    throw new Error(`Receipt scan failed (${response.status})`)
  }

  const data = await response.json()
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}'
  const parsed = JSON.parse(rawText)

  const amount = Math.max(0, Number(parsed.amount) || 0)
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.date || '')) ? parsed.date : ''

  return {
    amount,
    category: String(parsed.category || 'Other'),
    entry_kind: ['expense', 'income'].includes(parsed.entry_kind) ? parsed.entry_kind : 'expense',
    payment_method: ['cash', 'upi', 'card'].includes(parsed.payment_method) ? parsed.payment_method : 'upi',
    type: ['necessary', 'unnecessary'].includes(parsed.type) ? parsed.type : 'necessary',
    merchant_name: String(parsed.merchant_name || '').trim().slice(0, 120),
    note: String(parsed.note || '').trim().slice(0, 200),
    date: validDate,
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

function buildLocalCopilotReply(question, ctx) {
  const q = String(question || '').toLowerCase()
  const budgetLeft = Math.max(0, (ctx.monthlyBudget || 0) - (ctx.totalSpent || 0))
  const totalWallets = Number(ctx.totalWalletBalance || 0)

  if (q.includes('afford') || q.includes('buy') || q.includes('can i')) {
    const numMatch = q.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/)
    const target = numMatch ? Number(numMatch[1]) : 0
    if (target > 0) {
      const withinWallet = target <= totalWallets
      const withinBudget = ctx.monthlyBudget > 0 ? target <= budgetLeft : true
      return withinWallet && withinBudget
        ? `Yes — you have ₹${totalWallets.toLocaleString('en-IN')} across your wallets${ctx.monthlyBudget > 0 ? ` and ₹${budgetLeft.toLocaleString('en-IN')} left in this month's budget` : ''}. Just make sure it doesn't derail your savings goals.`
        : `Careful: ₹${target.toLocaleString('en-IN')} exceeds your ${!withinWallet ? `current wallet balance (₹${totalWallets.toLocaleString('en-IN')})` : `remaining monthly budget (₹${budgetLeft.toLocaleString('en-IN')})`}. Consider splitting or waiting until next month.`
    }
  }

  if (q.includes('save') || q.includes('goal')) {
    const topCat = ctx.topUnnecessary?.[0]
    return `Your Spend Score is ${ctx.score}/100 with ₹${totalWallets.toLocaleString('en-IN')} in wallets.${topCat ? ` Trimming ${topCat.category} (currently ₹${topCat.amount.toLocaleString('en-IN')} unnecessary) is your fastest way to boost savings.` : ''}`
  }

  return `This month you've spent ₹${Number(ctx.totalSpent || 0).toLocaleString('en-IN')} (Necessary: ₹${Number(ctx.necessary || 0).toLocaleString('en-IN')}, Unnecessary: ₹${Number(ctx.unnecessary || 0).toLocaleString('en-IN')}) and earned ₹${Number(ctx.totalIncome || 0).toLocaleString('en-IN')}. Daily burn rate is ₹${Number(ctx.dailyAvg || 0).toLocaleString('en-IN')}/day.`
}

/**
 * Interactive AI Finance Copilot: answers user questions using their live financial context.
 */
export async function askFinanceCopilot(question, context) {
  const cleanQ = String(question || '').trim()
  if (!cleanQ) throw new Error('Please type a question')

  const apiKey = import.meta.env.VITE_GEMINI_API_KEY
  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    return buildLocalCopilotReply(cleanQ, context)
  }

  const prompt = `You are a concise, practical Indian personal finance copilot (currency: ₹ INR).
Answer the user's question in 2-4 crisp sentences using ONLY their real numbers below. Do not invent numbers.

User Financial Snapshot:
${JSON.stringify(context, null, 2)}

User Question: ${cleanQ}`

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 250 },
        }),
      }
    )

    if (!response.ok) {
      if (response.status === 429) return buildLocalCopilotReply(cleanQ, context)
      throw new Error(`Copilot error ${response.status}`)
    }

    const data = await response.json()
    const reply = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim()
    return reply || buildLocalCopilotReply(cleanQ, context)
  } catch {
    return buildLocalCopilotReply(cleanQ, context)
  }
}
