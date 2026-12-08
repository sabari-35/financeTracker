/**
 * Professional responsive HTML email templates styled to match FinanceTracker's
 * Neumorphic (#F0F0F0) + Vibrant Orange (#F97316) UI system.
 */

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function fmtINR(n) {
  const num = Number(n) || 0
  return '&#8377;' + Math.abs(Math.round(num)).toLocaleString('en-IN')
}

function renderProgressBar({ label, rightLabel, pct, color }) {
  const safePct = Math.max(0, Math.min(100, Math.round(pct)))
  return `
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F8FAFC;border:1px solid #E5E7EB;border-radius:16px;padding:16px;margin-bottom:16px;">
      <tr>
        <td style="font-family:Inter,Arial,sans-serif;font-size:13px;font-weight:700;color:#1F2937;padding-bottom:8px;">
          ${escapeHtml(label)}
        </td>
        <td align="right" style="font-family:Inter,Arial,sans-serif;font-size:13px;font-weight:800;color:${color};padding-bottom:8px;">
          ${escapeHtml(rightLabel)}
        </td>
      </tr>
      <tr>
        <td colspan="2">
          <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#E5E7EB;border-radius:999px;height:12px;overflow:hidden;">
            <tr>
              <td width="${safePct}%" style="background:${color};height:12px;border-radius:999px;font-size:1px;line-height:1px;">&nbsp;</td>
              <td width="${100 - safePct}%" style="height:12px;font-size:1px;line-height:1px;">&nbsp;</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  `
}

function renderKpiRow(items) {
  const widthPct = Math.floor(100 / items.length)
  const cells = items
    .map(
      item => `
      <td width="${widthPct}%" valign="top" style="padding:4px;">
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F8FAFC;border:1px solid #E5E7EB;border-radius:14px;padding:12px;">
          <tr>
            <td style="font-family:Inter,Arial,sans-serif;font-size:11px;font-weight:600;color:#6B7280;text-transform:uppercase;letter-spacing:0.4px;padding-bottom:4px;">
              ${escapeHtml(item.label)}
            </td>
          </tr>
          <tr>
            <td style="font-family:Inter,Arial,sans-serif;font-size:18px;font-weight:800;color:${item.color || '#1F2937'};">
              ${item.valueHtml}
            </td>
          </tr>
          ${
            item.sub
              ? `<tr><td style="font-family:Inter,Arial,sans-serif;font-size:11px;color:#6B7280;padding-top:2px;">${escapeHtml(item.sub)}</td></tr>`
              : ''
          }
        </table>
      </td>`
    )
    .join('')

  return `
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:14px;">
      <tr>${cells}</tr>
    </table>
  `
}

function renderWalletStrip({ cash = 0, upi = 0, card = 0 }) {
  return `
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F8FAFC;border:1px solid #E5E7EB;border-radius:16px;padding:14px;margin-bottom:16px;">
      <tr>
        <td colspan="3" style="font-family:Inter,Arial,sans-serif;font-size:11px;font-weight:700;color:#6B7280;text-transform:uppercase;letter-spacing:0.6px;padding-bottom:10px;">
          Live Wallet Balances
        </td>
      </tr>
      <tr>
        <td width="33%" align="center" style="background:#FFFFFF;border:1px solid #E5E7EB;border-radius:12px;padding:10px;">
          <div style="font-family:Inter,Arial,sans-serif;font-size:11px;color:#6B7280;">&#128181; Cash</div>
          <div style="font-family:Inter,Arial,sans-serif;font-size:14px;font-weight:800;color:#22C55E;padding-top:4px;">${fmtINR(cash)}</div>
        </td>
        <td width="8"></td>
        <td width="33%" align="center" style="background:#FFFFFF;border:1px solid #E5E7EB;border-radius:12px;padding:10px;">
          <div style="font-family:Inter,Arial,sans-serif;font-size:11px;color:#6B7280;">&#128242; UPI</div>
          <div style="font-family:Inter,Arial,sans-serif;font-size:14px;font-weight:800;color:#3B82F6;padding-top:4px;">${fmtINR(upi)}</div>
        </td>
        <td width="8"></td>
        <td width="33%" align="center" style="background:#FFFFFF;border:1px solid #E5E7EB;border-radius:12px;padding:10px;">
          <div style="font-family:Inter,Arial,sans-serif;font-size:11px;color:#6B7280;">&#128179; Card</div>
          <div style="font-family:Inter,Arial,sans-serif;font-size:14px;font-weight:800;color:#A855F7;padding-top:4px;">${fmtINR(card)}</div>
        </td>
      </tr>
    </table>
  `
}

function renderLayout({
  accentColor = '#F97316',
  badgeText,
  badgeBg = '#FFF0E6',
  badgeColor = '#EA580C',
  headline,
  subtitle,
  userName,
  bodyHtml,
  ctaText = 'Open Finance Tracker',
  ctaUrl = '',
  footerNote = 'You received this alert because Email Alerts are enabled in your FinanceTracker Budget settings.',
}) {
  const safeName = escapeHtml(userName || 'there')
  const safeAppUrl = ctaUrl && /^https?:\/\//i.test(ctaUrl) ? ctaUrl : ''

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(headline)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F0F0F0;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#1F2937;">
  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F0F0F0;padding:28px 12px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;background-color:#FFFFFF;border-radius:24px;border:1px solid #E5E7EB;box-shadow:0 10px 30px rgba(15,23,42,0.08);overflow:hidden;">
          <!-- Top Accent Strip -->
          <tr>
            <td style="height:6px;background:linear-gradient(90deg,${accentColor},#FB923C);font-size:1px;line-height:1px;">&nbsp;</td>
          </tr>

          <!-- Brand Header -->
          <tr>
            <td style="padding:24px 28px 12px 28px;">
              <table width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td>
                    <span style="display:inline-block;background:#FFF7ED;border:1px solid #FED7AA;border-radius:12px;padding:6px 12px;font-size:15px;font-weight:800;color:#F97316;">
                      &#128176; Finance Tracker
                    </span>
                  </td>
                  <td align="right">
                    <span style="display:inline-block;background:${badgeBg};color:${badgeColor};border-radius:999px;padding:5px 12px;font-size:11px;font-weight:800;letter-spacing:0.4px;text-transform:uppercase;">
                      ${escapeHtml(badgeText)}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Headline -->
          <tr>
            <td style="padding:8px 28px 18px 28px;">
              <h1 style="margin:0 0 6px 0;font-size:22px;line-height:1.25;font-weight:800;color:#111827;">
                ${escapeHtml(headline)}
              </h1>
              <p style="margin:0;font-size:14px;line-height:1.5;color:#6B7280;">
                Hi <strong style="color:#1F2937;">${safeName}</strong> &mdash; ${escapeHtml(subtitle)}
              </p>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding:0 28px 24px 28px;">
              ${bodyHtml}
              ${
                safeAppUrl
                  ? `
                  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px;">
                    <tr>
                      <td align="center">
                        <a href="${escapeHtml(safeAppUrl)}" target="_blank" style="display:inline-block;background:linear-gradient(135deg,#F97316,#FB923C);color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:700;padding:13px 28px;border-radius:14px;box-shadow:0 4px 14px rgba(249,115,22,0.35);">
                          ${escapeHtml(ctaText)} &rarr;
                        </a>
                      </td>
                    </tr>
                  </table>
                  `
                  : ''
              }
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background:#F8FAFC;border-top:1px solid #E5E7EB;padding:16px 28px;text-align:center;">
              <p style="margin:0 0 4px 0;font-size:11px;line-height:1.5;color:#6B7280;">
                ${escapeHtml(footerNote)}
              </p>
              <p style="margin:0;font-size:11px;color:#9CA3AF;">
                Smart spending. Better savings. &bull; FinanceTracker
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

/**
 * 1. Monthly Budget Approaching Threshold (e.g. >= 80% used)
 */
export function buildBudgetWarningEmail({
  userName,
  monthLabel,
  spent,
  budget,
  threshold,
  pct,
  safeDaily,
  remainingDays,
  topCategories = [],
  wallets = {},
  appUrl = '',
}) {
  const remaining = Math.max(0, budget - spent)
  const topCatsHtml = topCategories.length
    ? `
      <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F8FAFC;border:1px solid #E5E7EB;border-radius:16px;padding:14px;margin-bottom:16px;">
        <tr>
          <td colspan="2" style="font-size:11px;font-weight:700;color:#6B7280;text-transform:uppercase;letter-spacing:0.6px;padding-bottom:8px;">
            Top Categories This Month
          </td>
        </tr>
        ${topCategories
          .slice(0, 3)
          .map(
            c => `
          <tr>
            <td style="font-size:13px;color:#1F2937;padding:5px 0;">${escapeHtml(c.icon || '')} ${escapeHtml(c.name)}</td>
            <td align="right" style="font-size:13px;font-weight:700;color:#F97316;padding:5px 0;">${fmtINR(c.amount)}</td>
          </tr>`
          )
          .join('')}
      </table>`
    : ''

  const bodyHtml = `
    ${renderProgressBar({
      label: `${monthLabel} Monthly Budget Used`,
      rightLabel: `${pct}% (${threshold}% Alert)`,
      pct,
      color: '#F59E0B',
    })}
    ${renderKpiRow([
      { label: 'Spent So Far', valueHtml: fmtINR(spent), color: '#F97316' },
      { label: 'Budget Limit', valueHtml: fmtINR(budget), color: '#1F2937' },
      { label: 'Remaining', valueHtml: fmtINR(remaining), color: '#22C55E', sub: `${remainingDays}d left` },
    ])}
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:14px;padding:12px 14px;margin-bottom:16px;">
      <tr>
        <td style="font-size:13px;color:#92400E;line-height:1.5;">
          &#9200; <strong>Safe-to-Spend Pace:</strong> Keep daily spending under <strong>${fmtINR(safeDaily)}/day</strong> for the remaining ${remainingDays} day${remainingDays === 1 ? '' : 's'} to stay on budget.
        </td>
      </tr>
    </table>
    ${topCatsHtml}
    ${renderWalletStrip(wallets)}
  `

  return {
    subject: `Heads up: You've used ${pct}% of your ${monthLabel} budget`,
    html: renderLayout({
      accentColor: '#F59E0B',
      badgeText: `${pct}% Budget Used`,
      badgeBg: '#FEF3C7',
      badgeColor: '#B45309',
      headline: 'Approaching Your Monthly Limit',
      subtitle: `you've crossed your ${threshold}% alert threshold for ${monthLabel}.`,
      userName,
      bodyHtml,
      ctaUrl: appUrl,
    }),
  }
}

/**
 * 2. Monthly Budget Exceeded (>= 100% used)
 */
export function buildBudgetExceededEmail({
  userName,
  monthLabel,
  spent,
  budget,
  pct,
  score,
  necessary,
  unnecessary,
  wallets = {},
  appUrl = '',
}) {
  const over = Math.max(0, spent - budget)
  const bodyHtml = `
    ${renderProgressBar({
      label: `${monthLabel} Monthly Cap Exceeded`,
      rightLabel: `${pct}% Used`,
      pct: 100,
      color: '#EF4444',
    })}
    ${renderKpiRow([
      { label: 'Total Spent', valueHtml: fmtINR(spent), color: '#EF4444' },
      { label: 'Over Limit By', valueHtml: `+${fmtINR(over)}`, color: '#DC2626' },
      { label: 'Spend Score', valueHtml: `${score}/100`, color: score >= 70 ? '#22C55E' : '#F59E0B' },
    ])}
    ${renderKpiRow([
      { label: 'Necessary Spend', valueHtml: fmtINR(necessary), color: '#22C55E' },
      { label: 'Unnecessary Spend', valueHtml: fmtINR(unnecessary), color: '#EF4444' },
    ])}
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#FEF2F2;border:1px solid #FECACA;border-radius:14px;padding:12px 14px;margin-bottom:16px;">
      <tr>
        <td style="font-size:13px;color:#991B1B;line-height:1.5;">
          &#128680; <strong>Action Recommended:</strong> Pause non-essential purchases or adjust your monthly budget cap if unexpected essential costs occurred.
        </td>
      </tr>
    </table>
    ${renderWalletStrip(wallets)}
  `

  return {
    subject: `Alert: ${monthLabel} budget exceeded by ₹${Math.round(over).toLocaleString('en-IN')}`,
    html: renderLayout({
      accentColor: '#EF4444',
      badgeText: 'Limit Exceeded',
      badgeBg: '#FEE2E2',
      badgeColor: '#DC2626',
      headline: 'Monthly Budget Limit Exceeded',
      subtitle: `your ${monthLabel} spending has gone over your configured cap.`,
      userName,
      bodyHtml,
      ctaUrl: appUrl,
    }),
  }
}

/**
 * 3. Category Limit Approaching or Exceeded
 */
export function buildCategoryLimitEmail({
  userName,
  monthLabel,
  categoryName,
  categoryIcon = '📦',
  spent,
  limit,
  pct,
  exceeded,
  recentNote = '',
  appUrl = '',
}) {
  const delta = exceeded ? spent - limit : limit - spent
  const color = exceeded ? '#EF4444' : '#F59E0B'
  const bodyHtml = `
    ${renderProgressBar({
      label: `${categoryIcon} ${categoryName} (${monthLabel})`,
      rightLabel: `${pct}% of Limit`,
      pct: Math.min(100, pct),
      color,
    })}
    ${renderKpiRow([
      { label: 'Category Spent', valueHtml: fmtINR(spent), color },
      { label: 'Category Limit', valueHtml: fmtINR(limit), color: '#1F2937' },
      {
        label: exceeded ? 'Over By' : 'Remaining',
        valueHtml: fmtINR(Math.max(0, delta)),
        color: exceeded ? '#EF4444' : '#22C55E',
      },
    ])}
    ${
      recentNote
        ? `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F8FAFC;border:1px solid #E5E7EB;border-radius:12px;padding:10px 14px;margin-bottom:16px;">
            <tr><td style="font-size:12px;color:#4B5563;">Latest entry: <strong>${escapeHtml(recentNote)}</strong></td></tr>
          </table>`
        : ''
    }
  `

  return {
    subject: exceeded
      ? `${categoryName} limit exceeded (${pct}% used)`
      : `${categoryName} budget almost full (${pct}% used)`,
    html: renderLayout({
      accentColor: color,
      badgeText: exceeded ? 'Category Exceeded' : 'Near Category Limit',
      badgeBg: exceeded ? '#FEE2E2' : '#FEF3C7',
      badgeColor: exceeded ? '#DC2626' : '#B45309',
      headline: exceeded ? `${categoryName} Budget Exceeded` : `${categoryName} Limit Almost Reached`,
      subtitle: exceeded
        ? `your ${categoryName} expenses crossed the ${monthLabel} cap.`
        : `you've used ${pct}% of your ${categoryName} budget for ${monthLabel}.`,
      userName,
      bodyHtml,
      ctaUrl: appUrl,
    }),
  }
}

/**
 * 4. Low Wallet Balance Warning
 */
export function buildLowWalletEmail({
  userName,
  walletLabel,
  balance,
  wallets = {},
  appUrl = '',
}) {
  const bodyHtml = `
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#FEF2F2;border:1px solid #FECACA;border-radius:16px;padding:16px;margin-bottom:16px;">
      <tr>
        <td style="font-size:14px;color:#991B1B;line-height:1.5;">
          Your <strong>${escapeHtml(walletLabel)}</strong> wallet balance is down to <strong>${fmtINR(balance)}</strong>. Transfer funds from another wallet or log an income credit to avoid blocked transactions.
        </td>
      </tr>
    </table>
    ${renderWalletStrip(wallets)}
  `

  return {
    subject: `Low ${walletLabel} wallet balance (₹${Math.round(balance).toLocaleString('en-IN')} left)`,
    html: renderLayout({
      accentColor: '#EF4444',
      badgeText: 'Low Wallet',
      badgeBg: '#FEE2E2',
      badgeColor: '#DC2626',
      headline: `Low ${walletLabel} Balance Alert`,
      subtitle: `your ${walletLabel} balance is running low.`,
      userName,
      bodyHtml,
      ctaUrl: appUrl,
    }),
  }
}

/**
 * 5. Daily Spending Report / Digest
 */
export function buildDailyDigestEmail({
  userName,
  reportDateLabel,
  todaySpent = 0,
  todayIncome = 0,
  todayTransactions = [],
  monthLabel,
  monthSpent = 0,
  monthlyBudget = 0,
  score = 100,
  cleanStreak = 0,
  wallets = {},
  appUrl = '',
}) {
  const budgetPct = monthlyBudget > 0 ? Math.round((monthSpent / monthlyBudget) * 100) : 0
  const budgetColor = budgetPct < 60 ? '#22C55E' : budgetPct < 85 ? '#F59E0B' : '#EF4444'

  const txRowsHtml =
    todayTransactions.length > 0
      ? todayTransactions
          .slice(0, 10)
          .map(t => {
            const kind = t.entry_kind || 'expense'
            const title =
              kind === 'transfer'
                ? `${String(t.payment_method || 'upi').toUpperCase()} -> ${String(t.to_payment_method || 'cash').toUpperCase()}`
                : kind === 'income'
                  ? t.income_source || 'Income Credit'
                  : t.categories?.name || 'Other'
            const sub = [t.merchant_name, t.note, String(t.payment_method || 'upi').toUpperCase()]
              .filter(Boolean)
              .join(' • ')
            const amtColor =
              kind === 'income' ? '#22C55E' : kind === 'transfer' ? '#3B82F6' : t.type === 'unnecessary' ? '#EF4444' : '#1F2937'
            const sign = kind === 'income' ? '+' : kind === 'transfer' ? '' : '-'
            const pill =
              kind === 'expense'
                ? `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:10px;font-weight:700;background:${
                    t.type === 'unnecessary' ? '#FEE2E2' : '#DCFCE7'
                  };color:${t.type === 'unnecessary' ? '#DC2626' : '#16A34A'};">${
                    t.type === 'unnecessary' ? 'UNNECESSARY' : 'NECESSARY'
                  }</span>`
                : `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:10px;font-weight:700;background:${
                    kind === 'income' ? '#DCFCE7' : '#DBEAFE'
                  };color:${kind === 'income' ? '#16A34A' : '#1D4ED8'};">${kind.toUpperCase()}</span>`

            return `
              <tr>
                <td style="padding:10px 0;border-bottom:1px solid #F1F5F9;">
                  <div style="font-size:13px;font-weight:700;color:#1F2937;">${escapeHtml(title)}</div>
                  <div style="font-size:11px;color:#6B7280;padding-top:2px;">${escapeHtml(sub)}</div>
                </td>
                <td align="right" style="padding:10px 0;border-bottom:1px solid #F1F5F9;">
                  <div style="font-size:13px;font-weight:800;color:${amtColor};">${sign}${fmtINR(t.amount)}</div>
                  <div style="padding-top:3px;">${pill}</div>
                </td>
              </tr>`
          })
          .join('')
      : `<tr><td colspan="2" align="center" style="padding:14px 0;font-size:13px;color:#6B7280;">No transactions logged on ${escapeHtml(reportDateLabel)}.</td></tr>`

  const bodyHtml = `
    ${renderKpiRow([
      { label: `${reportDateLabel} Spent`, valueHtml: fmtINR(todaySpent), color: '#F97316' },
      { label: 'Month Income', valueHtml: fmtINR(todayIncome), color: '#22C55E' },
      { label: 'Spend Score', valueHtml: `${score}/100`, color: score >= 70 ? '#22C55E' : '#F59E0B', sub: `${cleanStreak}d streak` },
    ])}
    ${
      monthlyBudget > 0
        ? renderProgressBar({
            label: `${monthLabel} Budget (${fmtINR(monthSpent)} / ${fmtINR(monthlyBudget)})`,
            rightLabel: `${budgetPct}% used`,
            pct: budgetPct,
            color: budgetColor,
          })
        : ''
    }
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F8FAFC;border:1px solid #E5E7EB;border-radius:16px;padding:14px;margin-bottom:16px;">
      <tr>
        <td colspan="2" style="font-size:11px;font-weight:700;color:#6B7280;text-transform:uppercase;letter-spacing:0.6px;padding-bottom:6px;">
          ${escapeHtml(reportDateLabel)} Activity (${todayTransactions.length})
        </td>
      </tr>
      ${txRowsHtml}
    </table>
    ${renderWalletStrip(wallets)}
  `

  return {
    subject: `Daily Finance Digest (${reportDateLabel}) — ₹${Math.round(todaySpent).toLocaleString('en-IN')} spent`,
    html: renderLayout({
      accentColor: '#F97316',
      badgeText: 'Daily Digest',
      badgeBg: '#FFF0E6',
      badgeColor: '#EA580C',
      headline: `Your ${reportDateLabel} Spending Report`,
      subtitle: `here is your daily financial snapshot and ${monthLabel} budget status.`,
      userName,
      bodyHtml,
      ctaText: 'View Full Analytics',
      ctaUrl: appUrl,
      footerNote: 'You received this daily summary because Daily Spending Reports are enabled in FinanceTracker.',
    }),
  }
}

/**
 * 6. Auto-Logged Recurring Subscriptions Notification
 */
export function buildRecurringLoggedEmail({ userName, loggedTransactions = [], wallets = {}, appUrl = '' }) {
  const total = loggedTransactions.reduce((s, t) => s + Number(t.amount || 0), 0)
  const rows = loggedTransactions
    .map(
      t => `
      <tr>
        <td style="padding:8px 0;border-bottom:1px solid #F1F5F9;font-size:13px;color:#1F2937;">
          <strong>${escapeHtml(t.note || t.merchant_name || t.categories?.name || 'Subscription')}</strong>
          <div style="font-size:11px;color:#6B7280;">${escapeHtml(String(t.payment_method || 'upi').toUpperCase())} &bull; ${escapeHtml(t.date || '')}</div>
        </td>
        <td align="right" style="padding:8px 0;border-bottom:1px solid #F1F5F9;font-size:13px;font-weight:800;color:#EF4444;">
          -${fmtINR(t.amount)}
        </td>
      </tr>`
    )
    .join('')

  const bodyHtml = `
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F8FAFC;border:1px solid #E5E7EB;border-radius:16px;padding:14px;margin-bottom:16px;">
      <tr>
        <td style="font-size:11px;font-weight:700;color:#6B7280;text-transform:uppercase;padding-bottom:6px;">
          Auto-Logged Subscriptions (${loggedTransactions.length})
        </td>
        <td align="right" style="font-size:13px;font-weight:800;color:#F97316;padding-bottom:6px;">
          Total: ${fmtINR(total)}
        </td>
      </tr>
      ${rows}
    </table>
    ${renderWalletStrip(wallets)}
  `

  return {
    subject: `${loggedTransactions.length} recurring subscription${loggedTransactions.length > 1 ? 's' : ''} auto-logged (₹${Math.round(total).toLocaleString('en-IN')})`,
    html: renderLayout({
      accentColor: '#3B82F6',
      badgeText: 'Auto-Logged',
      badgeBg: '#DBEAFE',
      badgeColor: '#1D4ED8',
      headline: 'Recurring Subscriptions Recorded',
      subtitle: 'your scheduled monthly subscriptions were automatically logged.',
      userName,
      bodyHtml,
      ctaText: 'Manage Subscriptions',
      ctaUrl: appUrl,
    }),
  }
}
